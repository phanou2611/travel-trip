-- Travel & Trip 1.7 : carnets personnels + groupes de voyage partagés.
-- À coller une fois dans Supabase › SQL Editor, puis « Run ». Peut être relancé sans risque.

create extension if not exists pgcrypto;

-- 1. Carnets personnels (un compte = ses carnets)
create table if not exists public.tt_docs (
  user_id    uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  path       text    not null,
  data       jsonb,
  deleted    boolean not null default false,
  updated_at bigint  not null default 0,
  primary key (user_id, path)
);
alter table public.tt_docs enable row level security;
drop policy if exists "tt_docs_proprietaire" on public.tt_docs;
create policy "tt_docs_proprietaire" on public.tt_docs
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2. Groupes de voyage : chaque membre lit et modifie les carnets du groupe
create table if not exists public.tt_groups (
  id         uuid primary key default gen_random_uuid(),
  name       text not null default 'Notre voyage',
  owner      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code       text not null unique default upper(encode(gen_random_bytes(4), 'hex')),
  created_at timestamptz not null default now()
);
create table if not exists public.tt_members (
  group_id  uuid not null references public.tt_groups(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  email     text,
  name      text,
  role      text not null default 'membre',
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create table if not exists public.tt_group_docs (
  group_id   uuid    not null references public.tt_groups(id) on delete cascade,
  path       text    not null,
  data       jsonb,
  deleted    boolean not null default false,
  updated_at bigint  not null default 0,
  updated_by uuid    default auth.uid(),
  primary key (group_id, path)
);

create or replace function public.tt_is_member(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tt_members where group_id = g and user_id = auth.uid())
$$;
create or replace function public.tt_is_owner(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tt_groups where id = g and owner = auth.uid())
$$;

alter table public.tt_groups     enable row level security;
alter table public.tt_members    enable row level security;
alter table public.tt_group_docs enable row level security;

drop policy if exists "tt_groups_lire"      on public.tt_groups;
drop policy if exists "tt_groups_modifier"  on public.tt_groups;
drop policy if exists "tt_groups_supprimer" on public.tt_groups;
create policy "tt_groups_lire"      on public.tt_groups for select to authenticated using (public.tt_is_member(id));
create policy "tt_groups_modifier"  on public.tt_groups for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy "tt_groups_supprimer" on public.tt_groups for delete to authenticated using (owner = auth.uid());

drop policy if exists "tt_members_lire"    on public.tt_members;
drop policy if exists "tt_members_retirer" on public.tt_members;
create policy "tt_members_lire"    on public.tt_members for select to authenticated using (public.tt_is_member(group_id));
-- on peut quitter un groupe ; le créateur peut retirer les autres (mais pas lui-même)
create policy "tt_members_retirer" on public.tt_members for delete to authenticated
  using ((user_id = auth.uid() and not public.tt_is_owner(group_id)) or (public.tt_is_owner(group_id) and user_id <> auth.uid()));

-- Carnets du groupe : tous les membres lisent et modifient ; seul le créateur crée, met à la corbeille ou supprime.
drop policy if exists "tt_group_docs_membres"   on public.tt_group_docs;
drop policy if exists "tt_group_docs_lire"      on public.tt_group_docs;
drop policy if exists "tt_group_docs_creer"     on public.tt_group_docs;
drop policy if exists "tt_group_docs_modifier"  on public.tt_group_docs;
drop policy if exists "tt_group_docs_supprimer" on public.tt_group_docs;
-- un membre peut « réécrire » un carnet qui existe déjà (l'application envoie un upsert), jamais en créer un
create or replace function public.tt_doc_exists(g uuid, p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tt_group_docs where group_id = g and path = p)
$$;
grant execute on function public.tt_doc_exists(uuid, text) to authenticated;
create policy "tt_group_docs_lire" on public.tt_group_docs for select to authenticated
  using (public.tt_is_member(group_id));
create policy "tt_group_docs_creer" on public.tt_group_docs for insert to authenticated
  with check (public.tt_is_owner(group_id) or (public.tt_is_member(group_id) and public.tt_doc_exists(group_id, path) and not deleted and (data ->> '_trash') is null));
create policy "tt_group_docs_modifier" on public.tt_group_docs for update to authenticated
  using (public.tt_is_member(group_id) and (public.tt_is_owner(group_id) or (data ->> '_trash') is null))
  with check (public.tt_is_member(group_id) and (public.tt_is_owner(group_id) or (not deleted and (data ->> '_trash') is null)));
create policy "tt_group_docs_supprimer" on public.tt_group_docs for delete to authenticated
  using (public.tt_is_owner(group_id));

-- Créer un groupe (le créateur en devient membre)
create or replace function public.tt_create_group(p_name text)
returns setof public.tt_groups language plpgsql security definer set search_path = public as $$
declare g public.tt_groups;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  insert into public.tt_groups (name, owner) values (coalesce(nullif(trim(p_name), ''), 'Notre voyage'), auth.uid()) returning * into g;
  insert into public.tt_members (group_id, user_id, email, name, role)
    values (g.id, auth.uid(), auth.jwt() ->> 'email', auth.jwt() -> 'user_metadata' ->> 'name', 'créateur');
  return next g;
end $$;

-- Rejoindre un groupe avec son code d'invitation
create or replace function public.tt_join_group(p_code text)
returns setof public.tt_groups language plpgsql security definer set search_path = public as $$
declare g public.tt_groups;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select * into g from public.tt_groups where code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  if not found then raise exception 'Code d''invitation inconnu'; end if;
  insert into public.tt_members (group_id, user_id, email, name) values (g.id, auth.uid(), auth.jwt() ->> 'email', auth.jwt() -> 'user_metadata' ->> 'name')
    on conflict (group_id, user_id) do nothing;
  return next g;
end $$;

-- chacun peut mettre à jour son propre prénom dans ses groupes
alter table public.tt_members add column if not exists name text;
create or replace function public.tt_set_name(p_name text)
returns void language sql security definer set search_path = public as $$
  update public.tt_members set name = nullif(left(trim(p_name), 40), '') where user_id = auth.uid()
$$;

-- Nouveau code d'invitation (l'ancien ne marche plus)
create or replace function public.tt_new_code(p_group uuid)
returns setof public.tt_groups language plpgsql security definer set search_path = public as $$
begin
  if not public.tt_is_owner(p_group) then raise exception 'Réservé au créateur du groupe'; end if;
  return query update public.tt_groups set code = upper(encode(gen_random_bytes(4), 'hex')) where id = p_group returning *;
end $$;

revoke all on function public.tt_create_group(text), public.tt_join_group(text), public.tt_new_code(uuid), public.tt_set_name(text) from public, anon;
grant execute on function public.tt_create_group(text), public.tt_join_group(text), public.tt_new_code(uuid), public.tt_set_name(text) to authenticated;
grant execute on function public.tt_is_member(uuid), public.tt_is_owner(uuid) to authenticated;
