-- RECAS — installation complète (toutes les migrations, rejouable)
-- ============================================================
-- RECAS — schéma Supabase (adhérents, cotisations, compteurs, état du site)
-- Conçu pour des millions d'adhérents : pagination par curseur, index adaptés,
-- compteurs tenus à jour par déclencheurs, accès uniquement par fonctions contrôlées.
-- ============================================================

-- ---------- outils ----------
create or replace function public.recas_norm(t text) returns text
language sql immutable parallel safe set search_path = ''
as $$ select btrim(regexp_replace(translate(lower(coalesce(t,'')),
  'àáâãäåçèéêëìíîïñòóôõöùúûüýÿœæ','aaaaaaceeeeiiiinooooouuuuyyoa'), '\s+', ' ', 'g')) $$;

create or replace function public.recas_ms(t timestamptz) returns bigint
language sql immutable parallel safe set search_path = ''
as $$ select (extract(epoch from t) * 1000)::bigint $$;

create or replace function public.recas_is_admin() returns boolean
language sql stable set search_path = ''
as $$ select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false) $$;

create sequence if not exists public.recas_num_seq;

-- ---------- tables ----------
create table if not exists public.membres (
  num            text collate "C" primary key,
  nom            text not null default '',
  prenom         text not null default '',
  tel            text not null default '',
  email          text not null default '',
  ddn            text not null default '',
  pays           text not null default '',
  ville          text not null default '',
  adr            text not null default '',
  created_at     timestamptz not null default now(),
  derniere_cotis timestamptz not null default 'epoch',
  dernier_montant numeric(12,2) not null default 0,
  nom_lc    text collate "C" generated always as (public.recas_norm(nom || ' ' || prenom)) stored,
  prenom_lc text collate "C" generated always as (public.recas_norm(prenom)) stored,
  tel_n     text generated always as (regexp_replace(tel, '\D', '', 'g')) stored,
  constraint membres_longueurs check (
    char_length(nom) <= 120 and char_length(prenom) <= 120 and char_length(tel) <= 40 and
    char_length(email) <= 200 and char_length(ddn) <= 20 and char_length(pays) <= 80 and
    char_length(ville) <= 120 and char_length(adr) <= 300)
);
create index if not exists membres_nom_idx     on public.membres (nom_lc, num);
create index if not exists membres_prenom_idx  on public.membres (prenom_lc, num);
create index if not exists membres_tel_idx     on public.membres (tel_n);
create index if not exists membres_cotis_idx   on public.membres (derniere_cotis, num);

create table if not exists public.cotis (
  id         text primary key default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  date       timestamptz not null default now(),
  nom        text not null default '',
  num        text collate "C" not null default '',
  montant    numeric(12,2) not null default 0,
  moyen      text not null default '',
  periode    text not null default '',
  statut     text not null default 'En attente' check (statut in ('En attente','Confirmée')),
  nom_lc     text collate "C" generated always as (public.recas_norm(nom)) stored,
  constraint cotis_longueurs check (char_length(nom) <= 120 and char_length(moyen) <= 60 and char_length(periode) <= 60 and char_length(num) <= 40),
  constraint cotis_montant check (montant >= 0 and montant <= 1000000)
);
create index if not exists cotis_recent_idx on public.cotis (created_at desc, id desc);
create index if not exists cotis_num_idx    on public.cotis (num, statut, date desc);
create index if not exists cotis_statut_idx on public.cotis (statut, created_at desc, id desc);
create index if not exists cotis_nom_idx    on public.cotis (nom_lc);

-- compteurs
create table if not exists public.recas_stats (
  id int primary key check (id = 1),
  membres bigint not null default 0, cotis_n bigint not null default 0,
  cotis_sum numeric(14,2) not null default 0, attente bigint not null default 0
);
insert into public.recas_stats (id) values (1) on conflict do nothing;
create table if not exists public.recas_pays   (pays text primary key, n bigint not null default 0);
create table if not exists public.recas_mois   (ym text primary key, total numeric(14,2) not null default 0);
create table if not exists public.recas_compta (yr int not null, moyen text not null, n bigint not null default 0,
  total numeric(14,2) not null default 0, primary key (yr, moyen));

-- état du site (réglages, annonces, événements, albums… = « public » ; messages, demandes, présences, journal… = « private »)
create table if not exists public.recas_state (
  key text primary key check (key in ('public','private')),
  data jsonb not null default '{}'::jsonb,
  writer text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.recas_state (key) values ('public'), ('private') on conflict do nothing;

-- ---------- sécurité : RLS partout, aucun accès direct aux données personnelles ----------
alter table public.membres      enable row level security;
alter table public.cotis        enable row level security;
alter table public.recas_stats  enable row level security;
alter table public.recas_pays   enable row level security;
alter table public.recas_mois   enable row level security;
alter table public.recas_compta enable row level security;
alter table public.recas_state  enable row level security;

revoke all on table public.membres, public.cotis, public.recas_stats, public.recas_pays,
  public.recas_mois, public.recas_compta, public.recas_state from anon, authenticated;

-- seule la ligne « public » de l'état est lisible directement (et en temps réel) ; l'administrateur lit aussi « private »
grant select on table public.recas_state to anon, authenticated;
drop policy if exists recas_state_public on public.recas_state;
create policy recas_state_public on public.recas_state for select to anon, authenticated using (key = 'public');
drop policy if exists recas_state_admin on public.recas_state;
create policy recas_state_admin on public.recas_state for select to authenticated using (public.recas_is_admin());

-- ---------- compteurs : déclencheurs ----------
create or replace function public.recas__apply_cotis(c public.cotis, sgn int) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if c.statut = 'Confirmée' then
    update public.recas_stats set cotis_n = cotis_n + sgn, cotis_sum = cotis_sum + sgn * c.montant where id = 1;
    insert into public.recas_mois (ym, total) values (to_char(c.date, 'YYYY-MM'), sgn * c.montant)
      on conflict (ym) do update set total = public.recas_mois.total + excluded.total;
    insert into public.recas_compta (yr, moyen, n, total)
      values (extract(year from c.date)::int, coalesce(nullif(btrim(c.moyen), ''), 'Autre'), sgn, sgn * c.montant)
      on conflict (yr, moyen) do update set n = public.recas_compta.n + excluded.n, total = public.recas_compta.total + excluded.total;
  elsif c.statut = 'En attente' then
    update public.recas_stats set attente = attente + sgn where id = 1;
  end if;
end $$;

create or replace function public.recas__touch_membre(p_num text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_num, '') = '' then return; end if;
  update public.membres m set
    derniere_cotis = coalesce((select max(c.date) from public.cotis c where c.num = m.num and c.statut = 'Confirmée'), 'epoch'),
    dernier_montant = coalesce((select c.montant from public.cotis c where c.num = m.num and c.statut = 'Confirmée'
                                order by c.date desc, c.created_at desc limit 1), 0)
  where m.num = p_num;
end $$;

create or replace function public.recas__trg_cotis() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if current_setting('recas.bulk', true) = '1' then return null; end if;
  if tg_op in ('UPDATE', 'DELETE') then perform public.recas__apply_cotis(old, -1); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform public.recas__apply_cotis(new, 1); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform public.recas__touch_membre(new.num); end if;
  if tg_op in ('UPDATE', 'DELETE') and (tg_op = 'DELETE' or old.num is distinct from new.num) then perform public.recas__touch_membre(old.num); end if;
  return null;
end $$;
drop trigger if exists recas_cotis_stats on public.cotis;
create trigger recas_cotis_stats after insert or update or delete on public.cotis
  for each row execute function public.recas__trg_cotis();

create or replace function public.recas__trg_membre() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare p_new text; p_old text;
begin
  if current_setting('recas.bulk', true) = '1' then return null; end if;
  if tg_op in ('INSERT', 'UPDATE') then p_new := coalesce(nullif(btrim(new.pays), ''), '—'); end if;
  if tg_op in ('UPDATE', 'DELETE') then p_old := coalesce(nullif(btrim(old.pays), ''), '—'); end if;
  if tg_op = 'INSERT' then
    update public.recas_stats set membres = membres + 1 where id = 1;
    insert into public.recas_pays (pays, n) values (p_new, 1) on conflict (pays) do update set n = public.recas_pays.n + 1;
  elsif tg_op = 'DELETE' then
    update public.recas_stats set membres = membres - 1 where id = 1;
    update public.recas_pays set n = n - 1 where pays = p_old;
  elsif p_new is distinct from p_old then
    update public.recas_pays set n = n - 1 where pays = p_old;
    insert into public.recas_pays (pays, n) values (p_new, 1) on conflict (pays) do update set n = public.recas_pays.n + 1;
  end if;
  return null;
end $$;
drop trigger if exists recas_membre_stats on public.membres;
create trigger recas_membre_stats after insert or delete or update of pays on public.membres
  for each row execute function public.recas__trg_membre();

-- ---------- représentation JSON (même forme que celle attendue par le site) ----------
create or replace function public.recas__j_membre(m public.membres, p_full boolean) returns jsonb
language sql stable set search_path = ''
as $$ select jsonb_build_object(
    'num', m.num, 'nom', m.nom, 'prenom', m.prenom, 'pays', m.pays, 'ville', m.ville,
    'date', public.recas_ms(m.created_at), 'derniereCotis', public.recas_ms(m.derniere_cotis),
    'dernierMontant', m.dernier_montant)
  || case when p_full then jsonb_build_object('tel', m.tel, 'email', m.email, 'ddn', m.ddn, 'adr', m.adr) else '{}'::jsonb end $$;

create or replace function public.recas__j_cotis(c public.cotis) returns jsonb
language sql stable set search_path = ''
as $$ select jsonb_build_object('id', c.id, 'date', public.recas_ms(c.date), 'created', public.recas_ms(c.created_at),
    'nom', c.nom, 'num', c.num, 'montant', c.montant, 'moyen', c.moyen, 'periode', c.periode, 'statut', c.statut,
    '_k', c.created_at::text) $$;

create or replace function public.recas__require_admin() returns void
language plpgsql stable set search_path = ''
as $$ begin if not public.recas_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if; end $$;

-- ============================================================
-- FONCTIONS PUBLIQUES (visiteurs)
-- ============================================================
create or replace function public.recas_get_stats() returns jsonb
language sql stable security definer set search_path = ''
as $$ select jsonb_build_object(
  'membres', s.membres, 'cotisN', s.cotis_n, 'cotisSum', s.cotis_sum, 'attente', s.attente,
  'seq', (select last_value from public.recas_num_seq),
  'pays', (select coalesce(jsonb_object_agg(pays, n), '{}'::jsonb) from public.recas_pays where n > 0),
  'mois', (select coalesce(jsonb_object_agg(ym, total), '{}'::jsonb) from public.recas_mois
           where ym >= to_char(now() - interval '8 months', 'YYYY-MM')),
  'compta', (select coalesce(jsonb_object_agg(yr::text, jsonb_build_object('n', n, 'total', total, 'moyen', moyen)), '{}'::jsonb)
             from (select yr, sum(n) n, sum(total) total, jsonb_object_agg(moyen, total) moyen
                   from public.recas_compta group by yr) q))
  from public.recas_stats s where s.id = 1 $$;

create or replace function public.recas_add_membre(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.membres; ex public.membres;
begin
  if coalesce(btrim(p->>'nom'), '') = '' or coalesce(btrim(p->>'prenom'), '') = ''
     or coalesce(btrim(p->>'tel'), '') = '' or coalesce(btrim(p->>'pays'), '') = '' then
    raise exception 'champs obligatoires manquants' using errcode = '22023';
  end if;
  -- même personne déjà inscrite (nom + prénom + téléphone) : on renvoie son numéro
  select * into ex from public.membres
    where nom_lc = public.recas_norm((p->>'nom') || ' ' || (p->>'prenom'))
      and length(tel_n) >= 6 and right(tel_n, 8) = right(regexp_replace(p->>'tel', '\D', '', 'g'), 8) limit 1;
  if found then return public.recas__j_membre(ex, false) || '{"existant":true}'::jsonb; end if;
  insert into public.membres (num, nom, prenom, tel, email, ddn, pays, ville, adr)
  values ('RECAS-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.recas_num_seq')::text, 5, '0'),
    btrim(p->>'nom'), btrim(p->>'prenom'), btrim(p->>'tel'), btrim(coalesce(p->>'email', '')), btrim(coalesce(p->>'ddn', '')),
    btrim(p->>'pays'), btrim(coalesce(p->>'ville', '')), btrim(coalesce(p->>'adr', '')))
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
  insert into public.cotis (nom, num, montant, moyen, statut)
  values (btrim(p->>'nom'), upper(btrim(coalesce(p->>'num', ''))), m,
          left(btrim(coalesce(p->>'moyen', '')), 60), 'En attente')
  returning * into v;
  return jsonb_build_object('id', v.id);
end $$;

-- liste des adhérents : coordonnées complètes pour l'administrateur, version publique (sans téléphone/e-mail/adresse) pour les autres
create or replace function public.recas_list_membres(p_search text default '', p_filter text default '',
  p_after_k text default null, p_after_n text default null, p_limit int default 30, p_days int default 366) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare t text := public.recas_norm(p_search); raw text := upper(btrim(coalesce(p_search, '')));
        dg text := regexp_replace(coalesce(p_search, ''), '\D', '', 'g');
        adm boolean := public.recas_is_admin(); lim int := least(greatest(coalesce(p_limit, 30), 1), 1000);
        cut timestamptz;
        res jsonb; cutoff timestamptz;
begin
  if p_filter in ('ok', 'late') then
    cut := nullif(p_after_k, '')::timestamptz;
    cutoff := now() - make_interval(days => least(greatest(coalesce(p_days, 366), 1), 3660));
    if p_filter = 'ok' then
      select coalesce(jsonb_agg(public.recas__j_membre(x, adm) || jsonb_build_object('_k', x.derniere_cotis::text) order by x.derniere_cotis desc, x.num desc), '[]'::jsonb)
      into res from (select * from public.membres m
        where m.derniere_cotis >= cutoff
          and (t = '' or m.nom_lc like t || '%' or m.prenom_lc like t || '%' or m.num like raw || '%')
          and (cut is null or (m.derniere_cotis, m.num) < (cut, p_after_n))
        order by m.derniere_cotis desc, m.num desc limit lim) x;
    else
      select coalesce(jsonb_agg(public.recas__j_membre(x, adm) || jsonb_build_object('_k', x.derniere_cotis::text) order by x.derniere_cotis, x.num), '[]'::jsonb)
      into res from (select * from public.membres m
        where m.derniere_cotis < cutoff
          and (t = '' or m.nom_lc like t || '%' or m.prenom_lc like t || '%' or m.num like raw || '%')
          and (cut is null or (m.derniere_cotis, m.num) > (cut, p_after_n))
        order by m.derniere_cotis, m.num limit lim) x;
    end if;
  else
    select coalesce(jsonb_agg(public.recas__j_membre(x, adm) || jsonb_build_object('_k', x.nom_lc) order by x.nom_lc, x.num), '[]'::jsonb)
    into res from (select * from public.membres m
      where (t = '' or m.nom_lc like t || '%' or m.prenom_lc like t || '%' or m.num like raw || '%'
             or (length(dg) >= 6 and m.tel_n = dg and adm))
        and (p_after_k is null or (m.nom_lc, m.num) > (p_after_k, p_after_n))
      order by m.nom_lc, m.num limit lim) x;
  end if;
  return res;
end $$;

-- vérification « numéro + téléphone » pour l'espace membre
create or replace function public.recas__verify(p_num text, p_tel text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.membres m
  where m.num = upper(btrim(coalesce(p_num, ''))) and length(m.tel_n) >= 6
    and right(m.tel_n, 8) = right(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g'), 8)
    and length(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g')) >= 6) $$;

create or replace function public.recas_space(p_num text, p_tel text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare m public.membres;
begin
  if not public.recas__verify(p_num, p_tel) then return null; end if;
  select * into m from public.membres where num = upper(btrim(p_num));
  return public.recas__j_membre(m, false);
end $$;

create or replace function public.recas_space_cotis(p_num text, p_tel text, p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare res jsonb;
begin
  if not public.recas__verify(p_num, p_tel) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.recas__j_cotis(x) order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.cotis c where c.num = upper(btrim(p_num))
        and (p_after_k is null or (c.created_at, c.id) < (p_after_k::timestamptz, p_after_id))
        order by c.created_at desc, c.id desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) x;
  return res;
end $$;

-- messages du formulaire de contact et signalements de décès (ajoutés sans écraser le travail de l'administrateur)
create or replace function public.recas_submit(p_kind text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare item jsonb; k text; ms bigint := public.recas_ms(now());
begin
  if length(p_payload::text) > 6000 then raise exception 'message trop long' using errcode = '22023'; end if;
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

-- ============================================================
-- FONCTIONS ADMINISTRATEUR (vérifient le rôle « admin »)
-- ============================================================
create or replace function public.recas_get_membres(p_nums text[]) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.recas__require_admin();
  return (select coalesce(jsonb_agg(public.recas__j_membre(m, true)), '[]'::jsonb) from public.membres m
          where m.num = any (select upper(btrim(n)) from unnest(p_nums) n));
end $$;

create or replace function public.recas_list_cotis(p_search text default '', p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare t text := public.recas_norm(p_search); raw text := upper(btrim(coalesce(p_search, ''))); res jsonb; st text;
begin
  perform public.recas__require_admin();
  st := case when t ~ '^(en )?attente|^pending' then 'En attente' when t ~ '^confirm' then 'Confirmée' else null end;
  select coalesce(jsonb_agg(public.recas__j_cotis(x) order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.cotis c
    where (t = '' or (st is not null and c.statut = st)
           or (st is null and (c.nom_lc like t || '%' or (raw like 'RECAS%' and c.num like raw || '%'))))
      and (p_after_k is null or (c.created_at, c.id) < (p_after_k::timestamptz, p_after_id))
    order by c.created_at desc, c.id desc limit least(greatest(coalesce(p_limit, 30), 1), 1000)) x;
  return res;
end $$;

create or replace function public.recas_add_cotis(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.cotis;
begin
  perform public.recas__require_admin();
  insert into public.cotis (nom, num, montant, moyen, periode, statut, date)
  values (left(btrim(coalesce(p->>'nom', '')), 120), upper(btrim(coalesce(p->>'num', ''))), coalesce(nullif(p->>'montant', '')::numeric, 0),
          left(btrim(coalesce(p->>'moyen', '')), 60), left(btrim(coalesce(p->>'periode', '')), 60),
          coalesce(nullif(p->>'statut', ''), 'Confirmée'), now())
  returning * into v;
  return public.recas__j_cotis(v) || jsonb_build_object('membre',
    (select public.recas__j_membre(m, true) from public.membres m where m.num = v.num));
end $$;

create or replace function public.recas_confirm_cotis(p_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.cotis; mm public.membres; n int;
begin
  perform public.recas__require_admin();
  select * into v from public.cotis where id = p_id for update;
  if not found then raise exception 'cotisation introuvable' using errcode = 'P0002'; end if;
  if v.statut <> 'Confirmée' then
    if v.num = '' then       -- rattachement au membre s'il n'y a pas d'ambiguïté
      select count(*) into n from public.membres m where m.nom_lc = public.recas_norm(v.nom)
        or public.recas_norm(m.prenom || ' ' || m.nom) = public.recas_norm(v.nom);
      if n = 1 then
        select m.* into mm from public.membres m where m.nom_lc = public.recas_norm(v.nom)
          or public.recas_norm(m.prenom || ' ' || m.nom) = public.recas_norm(v.nom) limit 1;
        v.num := mm.num;
      end if;
    end if;
    update public.cotis set statut = 'Confirmée', date = now(), num = v.num where id = p_id returning * into v;
  end if;
  return public.recas__j_cotis(v) || jsonb_build_object('membre',
    (select public.recas__j_membre(m, true) from public.membres m where m.num = v.num));
end $$;

create or replace function public.recas_edit_montant(p_id text, p_montant numeric) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.cotis;
begin
  perform public.recas__require_admin();
  update public.cotis set montant = p_montant where id = p_id returning * into v;
  if not found then raise exception 'cotisation introuvable' using errcode = 'P0002'; end if;
  return public.recas__j_cotis(v) || jsonb_build_object('membre',
    (select public.recas__j_membre(m, true) from public.membres m where m.num = v.num));
end $$;

create or replace function public.recas_del_cotis(p_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.cotis;
begin
  perform public.recas__require_admin();
  delete from public.cotis where id = p_id returning * into v;
  return jsonb_build_object('ok', found, 'membre',
    (select public.recas__j_membre(m, true) from public.membres m where m.num = v.num));
end $$;

create or replace function public.recas_edit_membre(p_num text, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v public.membres;
begin
  perform public.recas__require_admin();
  update public.membres set
    tel = case when p ? 'tel' then left(btrim(p->>'tel'), 40) else tel end,
    ville = case when p ? 'ville' then left(btrim(p->>'ville'), 120) else ville end,
    pays = case when p ? 'pays' then left(btrim(p->>'pays'), 80) else pays end
  where num = upper(btrim(p_num)) returning * into v;
  if not found then raise exception 'adhérent introuvable' using errcode = 'P0002'; end if;
  return public.recas__j_membre(v, true);
end $$;

create or replace function public.recas_del_membre(p_num text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.recas__require_admin();
  delete from public.membres where num = upper(btrim(p_num));
  return jsonb_build_object('ok', found);
end $$;

create or replace function public.recas_count_ajour(p_cut timestamptz) returns bigint
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.recas__require_admin();
  return (select count(*) from public.membres where derniere_cotis >= p_cut);
end $$;

-- sauvegarde de l'état du site (administrateur) ; les messages/demandes arrivés entre-temps sont conservés
create or replace function public.recas_save_state(p_scope text, p_data jsonb, p_writer text, p_base bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare cur jsonb; merged jsonb := coalesce(p_data, '{}'::jsonb); k text; extra jsonb; ts timestamptz;
begin
  perform public.recas__require_admin();
  if p_scope not in ('public', 'private') then raise exception 'portée inconnue' using errcode = '22023'; end if;
  select data into cur from public.recas_state where key = p_scope for update;
  if p_scope = 'private' and cur is not null then
    foreach k in array array['msgs', 'demandes'] loop
      select coalesce(jsonb_agg(e), '[]'::jsonb) into extra
      from jsonb_array_elements(coalesce(cur -> k, '[]'::jsonb)) e
      where coalesce((e ->> 'date')::bigint, 0) > coalesce(p_base, 0)
        and not exists (select 1 from jsonb_array_elements(coalesce(merged -> k, '[]'::jsonb)) x where x ->> 'id' = e ->> 'id');
      merged := jsonb_set(merged, array[k], coalesce(merged -> k, '[]'::jsonb) || extra, true);
    end loop;
  end if;
  insert into public.recas_state (key, data, writer, updated_at) values (p_scope, merged, coalesce(p_writer, ''), now())
  on conflict (key) do update set data = excluded.data, writer = excluded.writer, updated_at = excluded.updated_at
  returning updated_at into ts;
  return jsonb_build_object('data', merged, 'ts', public.recas_ms(ts));
end $$;

-- recalcul complet des compteurs et des « dernière cotisation » (soupape de sécurité)
create or replace function public.recas_recompute() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare mx bigint;
begin
  perform public.recas__require_admin();
  update public.membres m set derniere_cotis = s.d, dernier_montant = s.mt
    from (select distinct on (num) num, date d, montant mt from public.cotis where statut = 'Confirmée' order by num, date desc, created_at desc) s
    where m.num = s.num;
  update public.membres set derniere_cotis = 'epoch', dernier_montant = 0
    where derniere_cotis <> 'epoch' and not exists (select 1 from public.cotis c where c.num = membres.num and c.statut = 'Confirmée');
  truncate public.recas_pays, public.recas_mois, public.recas_compta;
  insert into public.recas_pays select coalesce(nullif(btrim(pays), ''), '—'), count(*) from public.membres group by 1;
  insert into public.recas_mois select to_char(date, 'YYYY-MM'), sum(montant) from public.cotis where statut = 'Confirmée' group by 1;
  insert into public.recas_compta select extract(year from date)::int, coalesce(nullif(btrim(moyen), ''), 'Autre'), count(*), sum(montant)
    from public.cotis where statut = 'Confirmée' group by 1, 2;
  update public.recas_stats set
    membres = (select count(*) from public.membres),
    cotis_n = (select count(*) from public.cotis where statut = 'Confirmée'),
    cotis_sum = coalesce((select sum(montant) from public.cotis where statut = 'Confirmée'), 0),
    attente = (select count(*) from public.cotis where statut = 'En attente') where id = 1;
  select coalesce(max(nullif(regexp_replace(num, '^.*-', ''), '')::bigint), 0) into mx from public.membres where num ~ '^RECAS-\d{4}-\d+$';
  perform setval('public.recas_num_seq', greatest(mx, (select last_value from public.recas_num_seq)), true);
  return public.recas_get_stats();
end $$;

-- restauration d'une sauvegarde (par lots) : écrase les lignes de même identifiant, compteurs recalculés ensuite
create or replace function public.recas_restore(p_membres jsonb, p_cotis jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare a int := 0; b int := 0;
begin
  perform public.recas__require_admin();
  perform set_config('recas.bulk', '1', true);
  insert into public.membres (num, nom, prenom, tel, email, ddn, pays, ville, adr, created_at)
  select upper(btrim(x.num)), left(coalesce(x.nom, ''), 120), left(coalesce(x.prenom, ''), 120), left(coalesce(x.tel, ''), 40),
         left(coalesce(x.email, ''), 200), left(coalesce(x.ddn, ''), 20), left(coalesce(x.pays, ''), 80),
         left(coalesce(x.ville, ''), 120), left(coalesce(x.adr, ''), 300),
         coalesce(to_timestamp(nullif(x.date, 0) / 1000.0), now())
  from jsonb_to_recordset(coalesce(p_membres, '[]'::jsonb)) as x(num text, nom text, prenom text, tel text, email text, ddn text, pays text, ville text, adr text, date bigint)
  where coalesce(btrim(x.num), '') <> ''
  on conflict (num) do update set nom = excluded.nom, prenom = excluded.prenom, tel = excluded.tel, email = excluded.email,
    ddn = excluded.ddn, pays = excluded.pays, ville = excluded.ville, adr = excluded.adr;
  get diagnostics a = row_count;
  insert into public.cotis (id, created_at, date, nom, num, montant, moyen, periode, statut)
  select coalesce(nullif(x.id, ''), gen_random_uuid()::text), coalesce(to_timestamp(nullif(x.date, 0) / 1000.0), now()),
         coalesce(to_timestamp(nullif(x.date, 0) / 1000.0), now()), left(coalesce(x.nom, ''), 120), upper(btrim(coalesce(x.num, ''))),
         coalesce(x.montant, 0), left(coalesce(x.moyen, ''), 60), left(coalesce(x.periode, ''), 60),
         case when x.statut = 'Confirmée' then 'Confirmée' else 'En attente' end
  from jsonb_to_recordset(coalesce(p_cotis, '[]'::jsonb)) as x(id text, date bigint, nom text, num text, montant numeric, moyen text, periode text, statut text)
  on conflict (id) do update set nom = excluded.nom, num = excluded.num, montant = excluded.montant, moyen = excluded.moyen,
    periode = excluded.periode, statut = excluded.statut, date = excluded.date;
  get diagnostics b = row_count;
  return jsonb_build_object('membres', a, 'cotis', b);
end $$;

-- à lancer UNE FOIS dans l'éditeur SQL après avoir créé le compte : select public.recas_make_admin('admin1@recas.app');
create or replace function public.recas_make_admin(p_email text) returns text
language plpgsql security definer set search_path = ''
as $$
begin
  update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
  where lower(email) = lower(p_email);
  if not found then return 'Aucun compte avec cet e-mail : créez-le d''abord dans Authentication → Users.'; end if;
  return 'OK : ' || p_email || ' est administrateur (reconnectez-vous sur le site).';
end $$;

-- ---------- droits d'exécution : explicites, rien par défaut ----------
do $$
declare f text;
begin
  foreach f in array array[
    'recas_norm(text)', 'recas_ms(timestamptz)', 'recas_is_admin()', 'recas__apply_cotis(public.cotis,int)',
    'recas__touch_membre(text)', 'recas__trg_cotis()', 'recas__trg_membre()', 'recas__j_membre(public.membres,boolean)',
    'recas__j_cotis(public.cotis)', 'recas__require_admin()', 'recas__verify(text,text)',
    'recas_get_stats()', 'recas_add_membre(jsonb)', 'recas_add_cotis_pending(jsonb)', 'recas_list_membres(text,text,text,text,int,int)',
    'recas_space(text,text)', 'recas_space_cotis(text,text,text,text,int)', 'recas_submit(text,jsonb)',
    'recas_get_membres(text[])', 'recas_list_cotis(text,text,text,int)', 'recas_add_cotis(jsonb)', 'recas_confirm_cotis(text)',
    'recas_edit_montant(text,numeric)', 'recas_del_cotis(text)', 'recas_edit_membre(text,jsonb)', 'recas_del_membre(text)',
    'recas_count_ajour(timestamptz)', 'recas_save_state(text,jsonb,text,bigint)', 'recas_recompute()',
    'recas_restore(jsonb,jsonb)', 'recas_make_admin(text)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- fonctions utilisées par les politiques / l'API, à ouvrir explicitement
grant execute on function public.recas_is_admin() to anon, authenticated;
grant execute on function public.recas_norm(text), public.recas_ms(timestamptz) to anon, authenticated;
-- visiteurs
grant execute on function public.recas_get_stats(), public.recas_add_membre(jsonb), public.recas_add_cotis_pending(jsonb),
  public.recas_list_membres(text,text,text,text,int,int), public.recas_space(text,text),
  public.recas_space_cotis(text,text,text,text,int), public.recas_submit(text,jsonb) to anon, authenticated;
-- administrateur (le contrôle du rôle est refait à l'intérieur de chaque fonction)
grant execute on function public.recas_get_membres(text[]), public.recas_list_cotis(text,text,text,int), public.recas_add_cotis(jsonb),
  public.recas_confirm_cotis(text), public.recas_edit_montant(text,numeric), public.recas_del_cotis(text),
  public.recas_edit_membre(text,jsonb), public.recas_del_membre(text), public.recas_count_ajour(timestamptz),
  public.recas_save_state(text,jsonb,text,bigint), public.recas_recompute(), public.recas_restore(jsonb,jsonb) to authenticated;

-- temps réel pour l'état du site
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.recas_state; exception when duplicate_object then null; end;
  end if;
end $$;
-- ============================================================
-- RECAS — stockage des photos, vidéos et fichiers (Supabase Storage)
-- Un seul bucket public en lecture « recas-media » ; seul l'administrateur
-- (app_metadata.role = 'admin') peut envoyer, remplacer ou supprimer.
-- 50 Mo max par fichier = limite du plan gratuit (augmentez si vous passez au plan Pro).
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit)
values ('recas-media', 'recas-media', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit;

drop policy if exists recas_media_admin_insert on storage.objects;
create policy recas_media_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'recas-media' and public.recas_is_admin());

drop policy if exists recas_media_admin_select on storage.objects;
create policy recas_media_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'recas-media' and public.recas_is_admin());

drop policy if exists recas_media_admin_update on storage.objects;
create policy recas_media_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'recas-media' and public.recas_is_admin())
  with check (bucket_id = 'recas-media' and public.recas_is_admin());

drop policy if exists recas_media_admin_delete on storage.objects;
create policy recas_media_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'recas-media' and public.recas_is_admin());
-- ============================================================
-- RECAS — reçus de cotisation scannés (illimités) + abonnements aux notifications + vérification QR
-- ============================================================

-- ---------- reçus scannés ----------
create table if not exists public.recus (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  num        text collate "C" not null default '',
  nom        text not null default '',
  nom_lc     text collate "C" generated always as (public.recas_norm(nom)) stored,
  montant    numeric(12,2),
  moyen      text not null default '',
  date_recu  date,
  ocr_text   text not null default '',
  path       text not null default '',
  statut     text not null default 'En attente' check (statut in ('En attente','Validé','Rejeté')),
  source     text not null default 'membre' check (source in ('membre','admin')),
  cotis_id   text,
  note       text not null default '',
  constraint recus_longueurs check (char_length(nom) <= 120 and char_length(moyen) <= 60 and char_length(ocr_text) <= 4000
    and char_length(path) <= 200 and char_length(note) <= 500 and char_length(num) <= 40),
  constraint recus_montant check (montant is null or (montant >= 0 and montant <= 1000000))
);
create index if not exists recus_recent_idx on public.recus (created_at desc, id desc);
create index if not exists recus_statut_idx on public.recus (statut, created_at desc, id desc);
create index if not exists recus_num_idx    on public.recus (num, created_at desc);
alter table public.recus enable row level security;
revoke all on table public.recus from anon, authenticated;

alter table public.recas_stats add column if not exists recus_attente bigint not null default 0;

create or replace function public.recas__trg_recus() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.statut = 'En attente' then
    update public.recas_stats set recus_attente = recus_attente - 1 where id = 1;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.statut = 'En attente' then
    update public.recas_stats set recus_attente = recus_attente + 1 where id = 1;
  end if;
  return null;
end $$;
drop trigger if exists recas_recus_stats on public.recus;
create trigger recas_recus_stats after insert or update of statut or delete on public.recus
  for each row execute function public.recas__trg_recus();

create or replace function public.recas__j_recu(r public.recus) returns jsonb
language sql stable set search_path = ''
as $$ select jsonb_build_object('id', r.id, 'date', public.recas_ms(r.created_at), 'num', r.num, 'nom', r.nom,
  'montant', r.montant, 'moyen', r.moyen, 'dateRecu', r.date_recu, 'ocr', r.ocr_text, 'path', r.path,
  'statut', r.statut, 'source', r.source, 'cotisId', r.cotis_id, 'note', r.note, '_k', r.created_at::text) $$;

-- le compteur de reçus à traiter est ajouté aux statistiques
create or replace function public.recas_get_stats() returns jsonb
language sql stable security definer set search_path = ''
as $$ select jsonb_build_object(
  'membres', s.membres, 'cotisN', s.cotis_n, 'cotisSum', s.cotis_sum, 'attente', s.attente, 'recusAttente', s.recus_attente,
  'seq', (select last_value from public.recas_num_seq),
  'pays', (select coalesce(jsonb_object_agg(pays, n), '{}'::jsonb) from public.recas_pays where n > 0),
  'mois', (select coalesce(jsonb_object_agg(ym, total), '{}'::jsonb) from public.recas_mois
           where ym >= to_char(now() - interval '8 months', 'YYYY-MM')),
  'compta', (select coalesce(jsonb_object_agg(yr::text, jsonb_build_object('n', n, 'total', total, 'moyen', moyen)), '{}'::jsonb)
             from (select yr, sum(n) n, sum(total) total, jsonb_object_agg(moyen, total) moyen
                   from public.recas_compta group by yr) q))
  from public.recas_stats s where s.id = 1 $$;

-- adhérent : envoie une preuve de paiement (numéro + téléphone), reste « En attente » jusqu'à validation
create or replace function public.recas_submit_recu(p_num text, p_tel text, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus; m public.membres; n int;
begin
  if not public.recas__verify(p_num, p_tel) then raise exception 'numéro ou téléphone incorrect' using errcode = '42501'; end if;
  if coalesce(p->>'path', '') !~ '^incoming/[A-Za-z0-9._-]{8,120}$' then raise exception 'fichier invalide' using errcode = '22023'; end if;
  select * into m from public.membres where num = upper(btrim(p_num));
  select count(*) into n from public.recus where num = m.num and statut = 'En attente';
  if n >= 30 then raise exception 'trop de reçus en attente : le bureau doit d''abord les traiter' using errcode = '53400'; end if;
  insert into public.recus (num, nom, montant, moyen, date_recu, ocr_text, path, source)
  values (m.num, btrim(m.prenom || ' ' || m.nom), nullif(p->>'montant', '')::numeric, left(coalesce(p->>'moyen', ''), 60),
          nullif(p->>'dateRecu', '')::date, left(coalesce(p->>'ocr', ''), 4000), p->>'path', 'membre')
  returning * into r;
  return public.recas__j_recu(r);
end $$;

create or replace function public.recas_space_recus(p_num text, p_tel text, p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare res jsonb;
begin
  if not public.recas__verify(p_num, p_tel) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.recas__j_recu(x) - 'path' - 'ocr' order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.recus r where r.num = upper(btrim(p_num))
        and (p_after_k is null or (r.created_at, r.id) < (p_after_k::timestamptz, p_after_id::uuid))
        order by r.created_at desc, r.id desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) x;
  return res;
end $$;

-- administrateur
create or replace function public.recas_add_recu(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus; m public.membres; nm text := '';
begin
  perform public.recas__require_admin();
  if coalesce(p->>'path', '') !~ '^[A-Za-z0-9/._-]{8,150}$' then raise exception 'fichier invalide' using errcode = '22023'; end if;
  select * into m from public.membres where num = upper(btrim(coalesce(p->>'num', '')));
  if found then nm := btrim(m.prenom || ' ' || m.nom); end if;
  insert into public.recus (num, nom, montant, moyen, date_recu, ocr_text, path, source)
  values (coalesce(m.num, upper(btrim(coalesce(p->>'num', '')))), coalesce(nullif(nm, ''), left(coalesce(p->>'nom', ''), 120)),
          nullif(p->>'montant', '')::numeric, left(coalesce(p->>'moyen', ''), 60), nullif(p->>'dateRecu', '')::date,
          left(coalesce(p->>'ocr', ''), 4000), p->>'path', 'admin')
  returning * into r;
  return public.recas__j_recu(r);
end $$;

create or replace function public.recas_list_recus(p_statut text default '', p_search text default '', p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare t text := public.recas_norm(p_search); raw text := upper(btrim(coalesce(p_search, ''))); res jsonb;
begin
  perform public.recas__require_admin();
  select coalesce(jsonb_agg(public.recas__j_recu(x) order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.recus r
    where (p_statut = '' or r.statut = p_statut)
      and (t = '' or r.nom_lc like t || '%' or (raw like 'RECAS%' and r.num like raw || '%'))
      and (p_after_k is null or (r.created_at, r.id) < (p_after_k::timestamptz, p_after_id::uuid))
    order by r.created_at desc, r.id desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x;
  return res;
end $$;

-- valide le reçu : crée la cotisation CONFIRMÉE (les compteurs et le statut « à jour » suivent automatiquement)
create or replace function public.recas_valider_recu(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus; c public.cotis; m public.membres; v_num text; v_nom text; v_mont numeric;
begin
  perform public.recas__require_admin();
  select * into r from public.recus where id = p_id for update;
  if not found then raise exception 'reçu introuvable' using errcode = 'P0002'; end if;
  if r.statut = 'Validé' then
    return public.recas__j_recu(r);
  end if;
  v_num := upper(btrim(coalesce(nullif(p->>'num', ''), r.num)));
  v_mont := coalesce(nullif(p->>'montant', '')::numeric, r.montant);
  if v_mont is null or v_mont <= 0 then raise exception 'montant requis' using errcode = '22023'; end if;
  select * into m from public.membres where num = v_num;
  v_nom := coalesce(case when found then btrim(m.prenom || ' ' || m.nom) end, nullif(btrim(coalesce(p->>'nom', '')), ''), r.nom, '');
  insert into public.cotis (nom, num, montant, moyen, periode, statut, date)
  values (left(v_nom, 120), case when m.num is not null then m.num else v_num end, v_mont,
          left(coalesce(nullif(p->>'moyen', ''), nullif(r.moyen, ''), 'Reçu scanné'), 60), left(coalesce(p->>'periode', ''), 60),
          'Confirmée', coalesce(r.date_recu::timestamptz, now()))
  returning * into c;
  update public.recus set statut = 'Validé', cotis_id = c.id, num = c.num, nom = v_nom, montant = v_mont,
      moyen = c.moyen where id = p_id returning * into r;
  return public.recas__j_recu(r) || jsonb_build_object('cotis', public.recas__j_cotis(c),
    'membre', (select public.recas__j_membre(mm, true) from public.membres mm where mm.num = c.num));
end $$;

create or replace function public.recas_rejeter_recu(p_id uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus;
begin
  perform public.recas__require_admin();
  update public.recus set statut = 'Rejeté', note = left(coalesce(p_note, ''), 500) where id = p_id and statut <> 'Validé' returning * into r;
  if not found then raise exception 'reçu introuvable ou déjà validé' using errcode = 'P0002'; end if;
  return public.recas__j_recu(r);
end $$;

create or replace function public.recas_del_recu(p_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus;
begin
  perform public.recas__require_admin();
  delete from public.recus where id = p_id returning * into r;
  return jsonb_build_object('ok', found, 'path', r.path);
end $$;

-- ---------- vérification publique d'une carte (QR) : prénom + initiale, pays, statut ----------
create or replace function public.recas_verify_public(p_num text, p_days int default 366) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare m public.membres;
begin
  select * into m from public.membres where num = upper(btrim(coalesce(p_num, '')));
  if not found then return null; end if;
  return jsonb_build_object('num', m.num, 'nom', m.prenom || ' ' || left(m.nom, 1) || '.', 'pays', m.pays,
    'depuis', public.recas_ms(m.created_at),
    'aJour', m.derniere_cotis >= now() - make_interval(days => least(greatest(coalesce(p_days, 366), 1), 3660)),
    'derniereCotis', public.recas_ms(m.derniere_cotis));
end $$;

-- ---------- notifications push : abonnements (envoi par la fonction Edge « send-push ») ----------
create table if not exists public.push_subs (
  endpoint   text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 600),
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  num        text not null default '',
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
revoke all on table public.push_subs from anon, authenticated;

create or replace function public.recas_push_subscribe(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.push_subs (endpoint, p256dh, auth, num)
  values (p->>'endpoint', p->'keys'->>'p256dh', p->'keys'->>'auth', left(upper(btrim(coalesce(p->>'num', ''))), 40))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, num = excluded.num;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.recas_push_unsubscribe(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.push_subs where endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.recas_push_count() returns bigint
language plpgsql stable security definer set search_path = ''
as $$ begin perform public.recas__require_admin(); return (select count(*) from public.push_subs); end $$;

-- ---------- droits ----------
do $$
declare f text;
begin
  foreach f in array array[
    'recas__trg_recus()', 'recas__j_recu(public.recus)', 'recas_get_stats()', 'recas_submit_recu(text,text,jsonb)',
    'recas_space_recus(text,text,text,text,int)', 'recas_add_recu(jsonb)', 'recas_list_recus(text,text,text,text,int)',
    'recas_valider_recu(uuid,jsonb)', 'recas_rejeter_recu(uuid,text)', 'recas_del_recu(uuid)', 'recas_verify_public(text,int)',
    'recas_push_subscribe(jsonb)', 'recas_push_unsubscribe(text)', 'recas_push_count()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.recas_get_stats(), public.recas_submit_recu(text,text,jsonb),
  public.recas_space_recus(text,text,text,text,int), public.recas_verify_public(text,int),
  public.recas_push_subscribe(jsonb), public.recas_push_unsubscribe(text) to anon, authenticated;
grant execute on function public.recas_add_recu(jsonb), public.recas_list_recus(text,text,text,text,int),
  public.recas_valider_recu(uuid,jsonb), public.recas_rejeter_recu(uuid,text), public.recas_del_recu(uuid),
  public.recas_push_count() to authenticated;

-- ---------- stockage des reçus : bucket PRIVÉ ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recas-recus', 'recas-recus', false, 3145728, array['image/jpeg', 'image/webp', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- tout le monde peut DÉPOSER une image dans incoming/ (adhérent sans compte) ; seul l'admin lit / supprime
drop policy if exists recas_recus_depot on storage.objects;
create policy recas_recus_depot on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'recas-recus' and name like 'incoming/%');
drop policy if exists recas_recus_admin_all on storage.objects;
create policy recas_recus_admin_all on storage.objects for all to authenticated
  using (bucket_id = 'recas-recus' and public.recas_is_admin())
  with check (bucket_id = 'recas-recus' and public.recas_is_admin());

-- la fonction Edge « send-push » (clé service_role, jamais exposée au site) lit/supprime les abonnements
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, delete on public.push_subs to service_role;
  end if;
end $$;
-- RECAS — Documents (archive privée : fichiers, scans, photos, vidéos, formulaires de décès)
-- Accès réservé à l'administrateur. Rejouable sans danger.

create table if not exists public.docs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  titre text not null check (char_length(titre) between 1 and 200),
  titre_lc text generated always as (lower(titre)) stored,
  categorie text not null default 'Autre' check (char_length(categorie) <= 60),
  nom_fichier text not null default '' check (char_length(nom_fichier) <= 255),
  path text not null unique check (path ~ '^[A-Za-z0-9_-][A-Za-z0-9/_.-]{2,199}$' and path !~ '\.\.'),
  mime text not null default '' check (char_length(mime) <= 100),
  taille bigint not null default 0 check (taille >= 0),
  note text not null default '' check (char_length(note) <= 1000),
  source text not null default 'import' check (source in ('import', 'scan', 'photo', 'video', 'formulaire'))
);
create index if not exists docs_created_idx on public.docs (created_at desc, id desc);
create index if not exists docs_cat_idx on public.docs (categorie, created_at desc);
create index if not exists docs_titre_idx on public.docs (titre_lc text_pattern_ops);
alter table public.docs enable row level security;
revoke all on public.docs from public, anon, authenticated;

create or replace function public.recas__j_doc(d public.docs) returns jsonb
language sql immutable set search_path = ''
as $$ select jsonb_build_object('id', d.id, '_k', d.created_at::text, 'date', (extract(epoch from d.created_at) * 1000)::bigint,
  'titre', d.titre, 'categorie', d.categorie, 'nom', d.nom_fichier, 'path', d.path, 'mime', d.mime, 'taille', d.taille,
  'note', d.note, 'source', d.source) $$;

create or replace function public.recas_add_doc(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare d public.docs;
begin
  perform public.recas__require_admin();
  insert into public.docs (titre, categorie, nom_fichier, path, mime, taille, note, source)
  values (left(btrim(coalesce(nullif(p->>'titre', ''), 'Document')), 200), left(btrim(coalesce(nullif(p->>'categorie', ''), 'Autre')), 60),
    left(coalesce(p->>'nom', ''), 255), p->>'path', left(coalesce(p->>'mime', ''), 100), coalesce(nullif(p->>'taille', '')::bigint, 0),
    left(coalesce(p->>'note', ''), 1000), coalesce(nullif(p->>'source', ''), 'import'))
  returning * into d;
  return public.recas__j_doc(d);
end $$;

create or replace function public.recas_list_docs(p_search text default '', p_cat text default '', p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare t text := lower(btrim(coalesce(p_search, ''))); res jsonb;
begin
  perform public.recas__require_admin();
  select coalesce(jsonb_agg(public.recas__j_doc(x) order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.docs d
    where (coalesce(p_cat, '') = '' or d.categorie = p_cat)
      and (t = '' or d.titre_lc like '%' || replace(replace(t, '%', ''), '_', '') || '%')
      and (p_after_k is null or (d.created_at, d.id) < (p_after_k::timestamptz, p_after_id::uuid))
    order by d.created_at desc, d.id desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x;
  return res;
end $$;

create or replace function public.recas_update_doc(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare d public.docs;
begin
  perform public.recas__require_admin();
  update public.docs set titre = left(btrim(coalesce(nullif(p->>'titre', ''), titre)), 200),
    categorie = left(btrim(coalesce(nullif(p->>'categorie', ''), categorie)), 60), note = left(coalesce(p->>'note', note), 1000)
  where id = p_id returning * into d;
  if not found then raise exception 'document introuvable' using errcode = 'P0002'; end if;
  return public.recas__j_doc(d);
end $$;

create or replace function public.recas_del_doc(p_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare d public.docs;
begin
  perform public.recas__require_admin();
  delete from public.docs where id = p_id returning * into d;
  if not found then return jsonb_build_object('deleted', false); end if;
  return jsonb_build_object('deleted', true, 'path', d.path);
end $$;

create or replace function public.recas_docs_stats() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.recas__require_admin();
  return (select jsonb_build_object('n', count(*), 'taille', coalesce(sum(taille), 0),
    'cats', coalesce((select jsonb_agg(jsonb_build_object('c', categorie, 'n', n) order by n desc)
       from (select categorie, count(*) n from public.docs group by categorie) q), '[]'::jsonb)) from public.docs);
end $$;

do $$
declare f text;
begin
  foreach f in array array['recas__j_doc(public.docs)', 'recas_add_doc(jsonb)', 'recas_list_docs(text,text,text,text,int)',
    'recas_update_doc(uuid,jsonb)', 'recas_del_doc(uuid)', 'recas_docs_stats()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.recas_add_doc(jsonb), public.recas_list_docs(text,text,text,text,int),
  public.recas_update_doc(uuid,jsonb), public.recas_del_doc(uuid), public.recas_docs_stats() to authenticated;

-- bucket PRIVÉ réservé à l'administrateur (50 Mo par fichier ; le plan gratuit Supabase plafonne à 50 Mo)
insert into storage.buckets (id, name, public, file_size_limit)
values ('recas-docs', 'recas-docs', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = null;

drop policy if exists recas_docs_admin_all on storage.objects;
create policy recas_docs_admin_all on storage.objects for all to authenticated
  using (bucket_id = 'recas-docs' and public.recas_is_admin())
  with check (bucket_id = 'recas-docs' and public.recas_is_admin());
-- RECAS — envoi du reçu de paiement bancaire par l'adhérent (nom, prénom, téléphone, PDF/scan) + justificatif d'envoi
-- Rejouable sans danger.

alter table public.recus add column if not exists ref text;
alter table public.recus add column if not exists nom_decl text not null default '';
alter table public.recus add column if not exists prenom_decl text not null default '';
alter table public.recus add column if not exists tel_decl text not null default '';
alter table public.recus add column if not exists ref_paiement text not null default '';
alter table public.recus add column if not exists mime text not null default '';
alter table public.recus add column if not exists alerte text not null default '';

update public.recus set ref = 'RC-' || upper(substr(replace(id::text, '-', ''), 1, 8)) where ref is null;
alter table public.recus alter column ref set default ('RC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)));
alter table public.recus alter column ref set not null;
create unique index if not exists recus_ref_idx on public.recus (ref);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'recus_longueurs2') then
    alter table public.recus add constraint recus_longueurs2 check (char_length(nom_decl) <= 80 and char_length(prenom_decl) <= 80
      and char_length(tel_decl) <= 30 and char_length(ref_paiement) <= 120 and char_length(mime) <= 60 and char_length(alerte) <= 200);
  end if;
end $$;

create or replace function public.recas__j_recu(r public.recus) returns jsonb
language sql stable set search_path = ''
as $$ select jsonb_build_object('id', r.id, 'ref', r.ref, 'date', public.recas_ms(r.created_at), 'num', r.num, 'nom', r.nom,
  'nomDecl', r.nom_decl, 'prenomDecl', r.prenom_decl, 'telDecl', r.tel_decl, 'refPaiement', r.ref_paiement, 'mime', r.mime, 'alerte', r.alerte,
  'montant', r.montant, 'moyen', r.moyen, 'dateRecu', r.date_recu, 'ocr', r.ocr_text, 'path', r.path,
  'statut', r.statut, 'source', r.source, 'cotisId', r.cotis_id, 'note', r.note, '_k', r.created_at::text) $$;

-- envoi par l'adhérent : numéro + téléphone vérifiés ; nom / prénom déclarés comparés au dossier (alerte si différents)
create or replace function public.recas_submit_recu(p_num text, p_tel text, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r public.recus; m public.membres; n int; al text := ''; dn text; dp text; dt text; mm text;
begin
  if not public.recas__verify(p_num, p_tel) then raise exception 'numéro ou téléphone incorrect' using errcode = '42501'; end if;
  if coalesce(p->>'path', '') !~ '^incoming/[A-Za-z0-9._-]{8,120}$' then raise exception 'fichier invalide' using errcode = '22023'; end if;
  mm := coalesce(p->>'mime', '');
  if mm <> '' and mm not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then raise exception 'type de fichier non accepté' using errcode = '22023'; end if;
  select * into m from public.membres where num = upper(btrim(p_num));
  select count(*) into n from public.recus where num = m.num and statut = 'En attente';
  if n >= 30 then raise exception 'trop de reçus en attente : le bureau doit d''abord les traiter' using errcode = '53400'; end if;
  dn := left(btrim(coalesce(p->>'nom', '')), 80); dp := left(btrim(coalesce(p->>'prenom', '')), 80); dt := left(btrim(coalesce(p_tel, '')), 30);
  if dn <> '' and public.recas_norm(dn) <> public.recas_norm(m.nom) then al := 'Nom déclaré différent du dossier : ' || dn; end if;
  if dp <> '' and public.recas_norm(dp) <> public.recas_norm(m.prenom) then al := btrim(al || ' Prénom déclaré différent : ' || dp); end if;
  insert into public.recus (num, nom, montant, moyen, date_recu, ocr_text, path, source, nom_decl, prenom_decl, tel_decl, ref_paiement, mime, alerte)
  values (m.num, btrim(m.prenom || ' ' || m.nom), nullif(p->>'montant', '')::numeric, left(coalesce(p->>'moyen', ''), 60),
          nullif(p->>'dateRecu', '')::date, left(coalesce(p->>'ocr', ''), 4000), p->>'path', 'membre', dn, dp, dt,
          left(coalesce(p->>'refPaiement', ''), 120), mm, left(al, 200))
  returning * into r;
  return public.recas__j_recu(r) - 'path' - 'ocr' - 'alerte';
end $$;

-- l'adhérent ne voit ni le chemin du fichier ni le texte lu
create or replace function public.recas_space_recus(p_num text, p_tel text, p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare res jsonb;
begin
  if not public.recas__verify(p_num, p_tel) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.recas__j_recu(x) - 'path' - 'ocr' - 'alerte' order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.recus r where r.num = upper(btrim(p_num))
        and (p_after_k is null or (r.created_at, r.id) < (p_after_k::timestamptz, p_after_id::uuid))
        order by r.created_at desc, r.id desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) x;
  return res;
end $$;

-- suivi d'un envoi avec sa référence + le téléphone du dossier
create or replace function public.recas_check_recu(p_ref text, p_tel text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare r public.recus;
begin
  select * into r from public.recus where ref = upper(btrim(coalesce(p_ref, '')));
  if not found or not public.recas__verify(r.num, p_tel) then return null; end if;
  return jsonb_build_object('ref', r.ref, 'num', r.num, 'date', public.recas_ms(r.created_at), 'statut', r.statut, 'montant', r.montant, 'note', r.note);
end $$;

-- recherche administrateur : nom, n° adhérent ou référence d'envoi
create or replace function public.recas_list_recus(p_statut text default '', p_search text default '', p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare t text := public.recas_norm(p_search); raw text := upper(btrim(coalesce(p_search, ''))); res jsonb;
begin
  perform public.recas__require_admin();
  select coalesce(jsonb_agg(public.recas__j_recu(x) order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.recus r
    where (p_statut = '' or r.statut = p_statut)
      and (t = '' or r.nom_lc like t || '%' or (raw like 'RECAS%' and r.num like raw || '%') or (raw like 'RC-%' and r.ref like raw || '%'))
      and (p_after_k is null or (r.created_at, r.id) < (p_after_k::timestamptz, p_after_id::uuid))
    order by r.created_at desc, r.id desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x;
  return res;
end $$;

revoke all on function public.recas_check_recu(text, text) from public, anon, authenticated;
grant execute on function public.recas_check_recu(text, text) to anon, authenticated;

-- le bucket des reçus accepte aussi les PDF (8 Mo)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recas-recus', 'recas-recus', false, 8388608, array['image/jpeg', 'image/webp', 'image/png', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- ============================================================
-- RECAS — v12 : « Mon espace » privé
--   • chaque adhérent a un CODE PERSONNEL (haché, jamais stocké en clair)
--   • 1re connexion : n° + téléphone d'inscription, puis création du code
--   • ensuite : n° + code (le téléphone ne suffit plus pour lire l'espace)
--   • 5 essais ratés = blocage 15 minutes (anti-devinette)
--   • le bureau peut réinitialiser le code d'un adhérent
-- Rejouable sans risque.
-- ============================================================

alter table public.membres add column if not exists pin_hash text;
alter table public.membres add column if not exists pin_set_at timestamptz;
alter table public.membres add column if not exists essais int not null default 0;
alter table public.membres add column if not exists bloque_jusqua timestamptz;

-- hachage étiré (20 000 tours de SHA-256 avec sel)
create or replace function public.recas__hash(p_secret text, p_salt text) returns text
language plpgsql immutable set search_path = ''
as $$
declare h bytea := convert_to(p_salt || ':' || coalesce(p_secret, ''), 'utf8'); s bytea := convert_to(p_salt, 'utf8'); i int;
begin
  for i in 1..20000 loop h := sha256(h || s); end loop;
  return encode(h, 'hex');
end $$;

create or replace function public.recas__phone_ok(m public.membres, p_secret text) returns boolean
language sql immutable set search_path = ''
as $$ select length(coalesce(m.tel_n, '')) >= 6
  and length(regexp_replace(coalesce(p_secret, ''), '\D', '', 'g')) >= 6
  and right(m.tel_n, 8) = right(regexp_replace(coalesce(p_secret, ''), '\D', '', 'g'), 8) $$;

create or replace function public.recas__pin_ok(m public.membres, p_secret text) returns boolean
language sql immutable set search_path = ''
as $$ select m.pin_hash is not null and coalesce(p_secret, '') <> ''
  and split_part(m.pin_hash, ':', 2) = public.recas__hash(p_secret, split_part(m.pin_hash, ':', 1)) $$;

-- vérification « simple » (envoi de reçu, suivi) : code OU téléphone, jamais si le compte est bloqué
create or replace function public.recas__verify(p_num text, p_tel text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.membres m
  where m.num = upper(btrim(coalesce(p_num, '')))
    and (m.bloque_jusqua is null or m.bloque_jusqua < now())
    and (public.recas__phone_ok(m, p_tel) or public.recas__pin_ok(m, p_tel))) $$;

-- authentification de l'ESPACE : compte les échecs, bloque après 5
create or replace function public.recas__auth_espace(p_num text, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.membres; ok boolean; n int;
begin
  select * into m from public.membres where num = upper(btrim(coalesce(p_num, '')));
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

-- connexion à l'espace : renvoie la fiche (complète) seulement si le code est créé
create or replace function public.recas_espace_login(p_num text, p_secret text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare a jsonb; m public.membres;
begin
  a := public.recas__auth_espace(p_num, p_secret);
  if (a->>'ok')::boolean and not (a->>'needPin')::boolean then
    select * into m from public.membres where num = upper(btrim(p_num));
    a := a || jsonb_build_object('membre', public.recas__j_membre(m, true));
  end if;
  return a;
end $$;

-- création / changement du code (secret actuel = téléphone la 1re fois, sinon l'ancien code)
create or replace function public.recas_espace_set_pin(p_num text, p_secret text, p_new text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare a jsonb; salt text;
begin
  if length(coalesce(p_new, '')) < 6 or length(p_new) > 64 then
    return jsonb_build_object('ok', false, 'error', 'Le code doit contenir au moins 6 caractères.');
  end if;
  if regexp_replace(p_new, '\D', '', 'g') = p_new and length(p_new) = 6 and p_new in ('123456', '000000', '111111', '654321') then
    return jsonb_build_object('ok', false, 'error', 'Code trop simple : choisissez-en un autre.');
  end if;
  a := public.recas__auth_espace(p_num, p_secret);
  if not (a->>'ok')::boolean then return a; end if;
  if exists (select 1 from public.membres m where m.num = upper(btrim(p_num))
      and regexp_replace(p_new, '\D', '', 'g') <> '' and right(m.tel_n, 8) = right(regexp_replace(p_new, '\D', '', 'g'), 8)) then
    return jsonb_build_object('ok', false, 'error', 'Le code ne doit pas être votre numéro de téléphone.');
  end if;
  salt := replace(gen_random_uuid()::text, '-', '');
  update public.membres set pin_hash = salt || ':' || public.recas__hash(p_new, salt), pin_set_at = now()
   where num = upper(btrim(p_num));
  return jsonb_build_object('ok', true);
end $$;

-- le bureau remet le compte à zéro (code oublié / compte bloqué)
create or replace function public.recas_reset_pin(p_num text) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform public.recas__require_admin();
  update public.membres set pin_hash = null, pin_set_at = null, essais = 0, bloque_jusqua = null where num = upper(btrim(p_num));
  return found;
end $$;

-- lecture de l'espace : code obligatoire (le téléphone seul ne donne plus rien)
create or replace function public.recas_space(p_num text, p_tel text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.membres; a jsonb;
begin
  a := public.recas__auth_espace(p_num, p_tel);
  if not (a->>'ok')::boolean or (a->>'needPin')::boolean then return null; end if;
  select * into m from public.membres where num = upper(btrim(p_num));
  return public.recas__j_membre(m, false);
end $$;

create or replace function public.recas_space_cotis(p_num text, p_tel text, p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare res jsonb; a jsonb;
begin
  a := public.recas__auth_espace(p_num, p_tel);
  if not (a->>'ok')::boolean or (a->>'needPin')::boolean then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.recas__j_cotis(x) order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.cotis c where c.num = upper(btrim(p_num))
        and (p_after_k is null or (c.created_at, c.id) < (p_after_k::timestamptz, p_after_id))
        order by c.created_at desc, c.id desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) x;
  return res;
end $$;

create or replace function public.recas_space_recus(p_num text, p_tel text, p_after_k text default null,
  p_after_id text default null, p_limit int default 30) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare res jsonb; a jsonb;
begin
  a := public.recas__auth_espace(p_num, p_tel);
  if not (a->>'ok')::boolean or (a->>'needPin')::boolean then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.recas__j_recu(x) - 'path' - 'ocr' - 'alerte' order by x.created_at desc, x.id desc), '[]'::jsonb) into res
  from (select * from public.recus r where r.num = upper(btrim(p_num))
        and (p_after_k is null or (r.created_at, r.id) < (p_after_k::timestamptz, p_after_id::uuid))
        order by r.created_at desc, r.id desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) x;
  return res;
end $$;

-- droits : jamais d'accès direct aux tables ; seules ces fonctions sont ouvertes
revoke all on function public.recas__hash(text, text), public.recas__phone_ok(public.membres, text),
  public.recas__pin_ok(public.membres, text), public.recas__auth_espace(text, text) from public, anon, authenticated;
revoke all on function public.recas__verify(text, text) from public, anon, authenticated;
revoke all on function public.recas_espace_login(text, text), public.recas_espace_set_pin(text, text, text),
  public.recas_reset_pin(text), public.recas_space(text, text),
  public.recas_space_cotis(text, text, text, text, int), public.recas_space_recus(text, text, text, text, int)
  from public, anon, authenticated;
grant execute on function public.recas_espace_login(text, text), public.recas_espace_set_pin(text, text, text),
  public.recas_space(text, text), public.recas_space_cotis(text, text, text, text, int),
  public.recas_space_recus(text, text, text, text, int) to anon, authenticated;
grant execute on function public.recas_reset_pin(text) to authenticated;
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
