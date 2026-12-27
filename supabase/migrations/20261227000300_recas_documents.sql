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
