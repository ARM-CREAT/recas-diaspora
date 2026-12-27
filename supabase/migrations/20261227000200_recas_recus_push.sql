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
