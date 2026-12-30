-- ============================================================
-- RECAS — v20 : sécurisation
--   1. anti-devinette partout (téléphone ET code), y compris l'envoi et le suivi de reçu
--   2. le code personnel n'est plus jamais écrit avec un reçu (+ nettoyage des anciens)
--   3. le montant versé par un membre n'est plus visible du public
--   4. limite d'envois par visiteur (inscriptions, messages, reçus, connexions)
--   5. dépôt de fichiers : nom contrôlé et volume plafonné
-- Rejouable sans risque. Aucune donnée de membre n'est supprimée.
-- ============================================================

-- ---------- limiteur d'envois ----------
create table if not exists public.recas_debit (
  cle text not null, fenetre timestamptz not null, n int not null default 0, primary key (cle, fenetre));
alter table public.recas_debit enable row level security;
revoke all on table public.recas_debit from public, anon, authenticated;

-- vrai si l'action est permise ; compte par visiteur (IP hachée) et au total, par heure
create or replace function public.recas__debit_ok(p_action text, p_max int, p_total int) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare h jsonb := '{}'::jsonb; ip text; f timestamptz := date_trunc('hour', now()); c int;
begin
  if public.recas_is_admin() then return true; end if;
  begin h := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb; exception when others then h := '{}'::jsonb; end;
  ip := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(btrim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''));
  if random() < 0.02 then delete from public.recas_debit where fenetre < now() - interval '2 days'; end if;
  if ip is not null then
    insert into public.recas_debit as d values (p_action || ':' || md5('recas' || f::text || ip), f, 1)
      on conflict (cle, fenetre) do update set n = d.n + 1 returning d.n into c;
    if c > p_max then return false; end if;
  end if;
  insert into public.recas_debit as d values (p_action || ':total', f, 1)
    on conflict (cle, fenetre) do update set n = d.n + 1 returning d.n into c;
  return c <= p_total;
end $$;

create or replace function public.recas__debit(p_action text, p_max int, p_total int) returns void
language plpgsql volatile security definer set search_path = ''
as $$ begin
  if not public.recas__debit_ok(p_action, p_max, p_total) then
    raise exception 'Trop d''envois : réessayez dans une heure.' using errcode = '53400';
  end if;
end $$;

-- ---------- contrôle d'identité avec comptage des échecs ----------
create or replace function public.recas__auth_espace(p_num text, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.membres; ok boolean; n int;
begin
  select * into m from public.membres where num = upper(btrim(coalesce(p_num, ''))) for update;   -- verrou : pas d'essais en parallèle
  if not found then return jsonb_build_object('ok', false); end if;
  if m.bloque_jusqua is not null and m.bloque_jusqua > now() then
    return jsonb_build_object('ok', false, 'locked', true,
      'minutes', greatest(1, ceil(extract(epoch from (m.bloque_jusqua - now())) / 60)::int));
  end if;
  if m.pin_hash is not null then ok := public.recas__pin_ok(m, p_secret); else ok := public.recas__phone_ok(m, p_secret); end if;
  if ok then
    if m.essais > 0 or m.bloque_jusqua is not null then
      update public.membres set essais = 0, bloque_jusqua = null where num = m.num;
    end if;
    return jsonb_build_object('ok', true, 'needPin', m.pin_hash is null);
  end if;
  n := m.essais + 1;
  if n >= 5 then
    update public.membres set essais = 0, bloque_jusqua = now() + interval '15 minutes' where num = m.num;
    return jsonb_build_object('ok', false, 'locked', true, 'minutes', 15);
  end if;
  update public.membres set essais = n where num = m.num;
  return jsonb_build_object('ok', false, 'restants', 5 - n);
end $$;

-- envoi / suivi d'un reçu : téléphone OU code, avec le même blocage après 5 échecs
create or replace function public.recas__gate(p_num text, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.membres; n int; bad constant text := 'numéro ou téléphone incorrect';
begin
  select * into m from public.membres where num = upper(btrim(coalesce(p_num, ''))) for update;
  if not found then return jsonb_build_object('ok', false, 'error', bad); end if;
  if m.bloque_jusqua is not null and m.bloque_jusqua > now() then
    return jsonb_build_object('ok', false, 'locked', true, 'error', 'Trop d''essais : réessayez dans 15 minutes.');
  end if;
  if public.recas__phone_ok(m, p_secret) or public.recas__pin_ok(m, p_secret) then
    return jsonb_build_object('ok', true);   -- ne remet pas le compteur à zéro (le téléphone ne doit pas effacer les essais sur le code)
  end if;
  n := m.essais + 1;
  update public.membres set essais = case when n >= 5 then 0 else n end,
    bloque_jusqua = case when n >= 5 then now() + interval '15 minutes' else bloque_jusqua end where num = m.num;
  return jsonb_build_object('ok', false, 'error', bad);
end $$;

create or replace function public.recas_espace_login(p_num text, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare a jsonb; m public.membres;
begin
  if not public.recas__debit_ok('connexion', 40, 3000) then return jsonb_build_object('ok', false, 'locked', true, 'minutes', 60); end if;
  a := public.recas__auth_espace(p_num, p_secret);
  if (a->>'ok')::boolean and not (a->>'needPin')::boolean then
    select * into m from public.membres where num = upper(btrim(p_num));
    a := a || jsonb_build_object('membre', public.recas__j_membre(m, true));
  end if;
  return a;
end $$;

create or replace function public.recas_submit_recu(p_num text, p_tel text, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus; m public.membres; n int; al text := ''; dn text; dp text; dt text; mm text; g jsonb;
begin
  perform public.recas__debit('recu', 20, 200);
  g := public.recas__gate(p_num, p_tel);
  if not (g->>'ok')::boolean then return g; end if;   -- pas d'exception : l'essai raté doit rester compté
  if coalesce(p->>'path', '') !~ '^incoming/[A-Za-z0-9._-]{8,120}$' then raise exception 'fichier invalide' using errcode = '22023'; end if;
  mm := coalesce(p->>'mime', '');
  if mm <> '' and mm not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then raise exception 'type de fichier non accepté' using errcode = '22023'; end if;
  select * into m from public.membres where num = upper(btrim(p_num));
  select count(*) into n from public.recus where num = m.num and statut = 'En attente';
  if n >= 30 then raise exception 'trop de reçus en attente : le bureau doit d''abord les traiter' using errcode = '53400'; end if;
  dn := left(btrim(coalesce(p->>'nom', '')), 80); dp := left(btrim(coalesce(p->>'prenom', '')), 80); dt := left(case when public.recas__phone_ok(m, p_tel) then btrim(p_tel) else coalesce(m.tel, '') end, 30);   -- jamais le code personnel
  if dn <> '' and public.recas_norm(dn) <> public.recas_norm(m.nom) then al := 'Nom déclaré différent du dossier : ' || dn; end if;
  if dp <> '' and public.recas_norm(dp) <> public.recas_norm(m.prenom) then al := btrim(al || ' Prénom déclaré différent : ' || dp); end if;
  insert into public.recus (num, nom, montant, moyen, date_recu, ocr_text, path, source, nom_decl, prenom_decl, tel_decl, ref_paiement, mime, alerte)
  values (m.num, btrim(m.prenom || ' ' || m.nom), nullif(p->>'montant', '')::numeric, left(coalesce(p->>'moyen', ''), 60),
          nullif(p->>'dateRecu', '')::date, left(coalesce(p->>'ocr', ''), 4000), p->>'path', 'membre', dn, dp, dt,
          left(coalesce(p->>'refPaiement', ''), 120), mm, left(al, 200))
  returning * into r;
  return public.recas__j_recu(r) - 'path' - 'ocr' - 'alerte';
end $$;

create or replace function public.recas_check_recu(p_ref text, p_tel text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare r public.recus;
begin
  if not public.recas__debit_ok('suivi', 40, 2000) then return null; end if;
  select * into r from public.recus where ref = upper(btrim(coalesce(p_ref, '')));
  if not found then return null; end if;
  if not (public.recas__gate(r.num, p_tel)->>'ok')::boolean then return null; end if;
  return jsonb_build_object('ref', r.ref, 'num', r.num, 'date', public.recas_ms(r.created_at), 'statut', r.statut, 'montant', r.montant, 'note', r.note);
end $$;

-- nettoyage : un ancien reçu envoyé depuis « Mon espace » a pu garder le code au lieu du téléphone
update public.recus r set tel_decl = left(coalesce(m.tel, ''), 30)
  from public.membres m
  where m.num = r.num and coalesce(r.tel_decl, '') <> '' and not public.recas__phone_ok(m, r.tel_decl);

-- ---------- liste publique : sans montant ----------
create or replace function public.recas__j_liste(m public.membres, p_adm boolean) returns jsonb
language sql stable set search_path = ''
as $$ select case when p_adm then public.recas__j_membre(m, true) else public.recas__j_membre(m, false) - 'dernierMontant' end $$;

create or replace function public.recas_list_membres(p_search text default '', p_filter text default '',
  p_after_k text default null, p_after_n text default null, p_limit int default 30, p_days int default 366) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare t text := public.recas_norm(p_search); raw text := upper(btrim(coalesce(p_search, '')));
        dg text := regexp_replace(coalesce(p_search, ''), '\D', '', 'g');
        adm boolean := public.recas_is_admin(); lim int := least(greatest(coalesce(p_limit, 30), 1), case when public.recas_is_admin() then 1000 else 100 end);
        cut timestamptz;
        res jsonb; cutoff timestamptz;
begin
  if p_filter in ('ok', 'late') then
    cut := nullif(p_after_k, '')::timestamptz;
    cutoff := now() - make_interval(days => least(greatest(coalesce(p_days, 366), 1), 3660));
    if p_filter = 'ok' then
      select coalesce(jsonb_agg(public.recas__j_liste(x, adm) || jsonb_build_object('_k', x.derniere_cotis::text) order by x.derniere_cotis desc, x.num desc), '[]'::jsonb)
      into res from (select * from public.membres m
        where m.derniere_cotis >= cutoff
          and (t = '' or m.nom_lc like t || '%' or m.prenom_lc like t || '%' or m.num like raw || '%')
          and (cut is null or (m.derniere_cotis, m.num) < (cut, p_after_n))
        order by m.derniere_cotis desc, m.num desc limit lim) x;
    else
      select coalesce(jsonb_agg(public.recas__j_liste(x, adm) || jsonb_build_object('_k', x.derniere_cotis::text) order by x.derniere_cotis, x.num), '[]'::jsonb)
      into res from (select * from public.membres m
        where m.derniere_cotis < cutoff
          and (t = '' or m.nom_lc like t || '%' or m.prenom_lc like t || '%' or m.num like raw || '%')
          and (cut is null or (m.derniere_cotis, m.num) > (cut, p_after_n))
        order by m.derniere_cotis, m.num limit lim) x;
    end if;
  else
    select coalesce(jsonb_agg(public.recas__j_liste(x, adm) || jsonb_build_object('_k', x.nom_lc) order by x.nom_lc, x.num), '[]'::jsonb)
    into res from (select * from public.membres m
      where (t = '' or m.nom_lc like t || '%' or m.prenom_lc like t || '%' or m.num like raw || '%'
             or (length(dg) >= 6 and m.tel_n = dg and adm))
        and (p_after_k is null or (m.nom_lc, m.num) > (p_after_k, p_after_n))
      order by m.nom_lc, m.num limit lim) x;
  end if;
  return res;
end $$;

-- ---------- formulaires publics : tailles et débit limités ----------
create or replace function public.recas_add_membre(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.membres; ex public.membres;
begin
  if coalesce(btrim(p->>'nom'), '') = '' or coalesce(btrim(p->>'prenom'), '') = ''
     or coalesce(btrim(p->>'tel'), '') = '' or coalesce(btrim(p->>'pays'), '') = '' then
    raise exception 'champs obligatoires manquants' using errcode = '22023';
  end if;
  if length(p::text) > 4000 then raise exception 'données trop longues' using errcode = '22023'; end if;
  perform public.recas__debit('inscription', 15, 200);
  -- même personne déjà inscrite (nom + prénom + téléphone) : on renvoie son numéro
  select * into ex from public.membres
    where nom_lc = public.recas_norm((p->>'nom') || ' ' || (p->>'prenom'))
      and length(tel_n) >= 6 and right(tel_n, 8) = right(regexp_replace(p->>'tel', '\D', '', 'g'), 8) limit 1;
  if found then return public.recas__j_membre(ex, false) || '{"existant":true}'::jsonb; end if;
  insert into public.membres (num, nom, prenom, tel, email, ddn, pays, ville, adr)
  values ('RECAS-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.recas_num_seq')::text, 5, '0'),
    left(btrim(p->>'nom'), 80), left(btrim(p->>'prenom'), 80), left(btrim(p->>'tel'), 30), left(btrim(coalesce(p->>'email', '')), 160), left(btrim(coalesce(p->>'ddn', '')), 20),
    left(btrim(p->>'pays'), 60), left(btrim(coalesce(p->>'ville', '')), 80), left(btrim(coalesce(p->>'adr', '')), 200))
  returning * into v;
  return public.recas__j_membre(v, false);
end $$;

create or replace function public.recas_add_cotis_pending(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.cotis; m numeric;
begin
  m := nullif(p->>'montant', '')::numeric;
  if coalesce(btrim(p->>'nom'), '') = '' or m is null or m <= 0 or m > 5000 then
    raise exception 'données invalides' using errcode = '22023';
  end if;
  perform public.recas__debit('cotisation', 15, 200);
  insert into public.cotis (nom, num, montant, moyen, statut)
  values (left(btrim(p->>'nom'), 120), left(upper(btrim(coalesce(p->>'num', ''))), 40), m,
          left(btrim(coalesce(p->>'moyen', '')), 60), 'En attente')
  returning * into v;
  return jsonb_build_object('id', v.id);
end $$;

create or replace function public.recas_submit(p_kind text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare item jsonb; k text; ms bigint := public.recas_ms(now());
begin
  if length(p_payload::text) > 6000 then raise exception 'message trop long' using errcode = '22023'; end if;
  perform public.recas__debit('message', 8, 100);
  if p_kind = 'msg' then
    k := 'msgs';
    if coalesce(btrim(p_payload->>'txt'), '') = '' then raise exception 'message vide' using errcode = '22023'; end if;
    item := jsonb_build_object('id', 'm' || ms || substr(md5(random()::text), 1, 5), 'date', ms, 'lu', false,
      'nom', left(coalesce(p_payload->>'nom', ''), 120), 'mail', left(coalesce(p_payload->>'mail', ''), 200), 'txt', left(p_payload->>'txt', 3000));
  elsif p_kind = 'demande' then
    k := 'demandes';
    if coalesce(btrim(p_payload->>'defunt'), '') = '' or coalesce(btrim(p_payload->>'declarant'), '') = '' or coalesce(btrim(p_payload->>'tel'), '') = '' then
      raise exception 'champs obligatoires manquants' using errcode = '22023';
    end if;
    item := jsonb_build_object('id', 'd' || ms || substr(md5(random()::text), 1, 5), 'date', ms, 'statut', 'Nouvelle',
      'defunt', left(p_payload->>'defunt', 120), 'num', left(coalesce(p_payload->>'num', ''), 40), 'declarant', left(p_payload->>'declarant', 120),
      'lien', left(coalesce(p_payload->>'lien', ''), 80), 'tel', left(p_payload->>'tel', 40), 'pays', left(coalesce(p_payload->>'pays', ''), 80),
      'info', left(coalesce(p_payload->>'info', ''), 2000));
  else
    raise exception 'type inconnu' using errcode = '22023';
  end if;
  update public.recas_state set data = jsonb_set(data, array[k], coalesce(data -> k, '[]'::jsonb) || item, true), updated_at = now()
  where key = 'private';
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.recas_push_subscribe(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p->>'endpoint', '') !~ '^https://[a-z0-9.-]+\.(googleapis\.com|mozilla\.com|push\.apple\.com|windows\.com)/' or length(p::text) > 3000 then
    raise exception 'abonnement invalide' using errcode = '22023';
  end if;
  perform public.recas__debit('push', 20, 1000);
  insert into public.push_subs (endpoint, p256dh, auth, num)
  values (p->>'endpoint', p->'keys'->>'p256dh', p->'keys'->>'auth', left(upper(btrim(coalesce(p->>'num', ''))), 40))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, num = excluded.num;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- dépôt des reçus : nom contrôlé, 300 fichiers par heure au plus ----------
create or replace function public.recas_depot_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(p_name, '') !~ '^incoming/[A-Za-z0-9._-]{8,120}$' then return false; end if;
  return (select count(*) from storage.objects o where o.bucket_id = 'recas-recus' and o.created_at > now() - interval '1 hour') < 300;
end $$;
drop policy if exists recas_recus_depot on storage.objects;
create policy recas_recus_depot on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'recas-recus' and public.recas_depot_ok(name));

-- ---------- droits ----------
revoke all on function public.recas__debit_ok(text, int, int), public.recas__debit(text, int, int), public.recas__gate(text, text),
  public.recas__auth_espace(text, text), public.recas__j_liste(public.membres, boolean) from public, anon, authenticated;
revoke all on function public.recas_depot_ok(text) from public;
grant execute on function public.recas_depot_ok(text) to anon, authenticated;
