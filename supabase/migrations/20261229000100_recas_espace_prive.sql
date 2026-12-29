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
