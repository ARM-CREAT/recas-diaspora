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
