-- Travel & Trip 1.8 : carnets personnels + groupes de voyage partagés.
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

-- Travel & Trip 1.8 : destinations (pays), accès par personne et invitations avec accès choisis.
-- 1. Accès de chaque membre : 'pays:<id>' (voir la destination), 'paysall:<id>' (tous ses carnets, même futurs),
--    'carnet:carnets/<id>' (un carnet précis), 'detente:<id>' (l'espace Détente du pays).
create table if not exists public.tt_access (
  group_id uuid not null references public.tt_groups(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  scope    text not null,
  primary key (group_id, user_id, scope)
);
-- 2. Invitations : chaque code donne les accès choisis par le créateur du groupe.
create table if not exists public.tt_invites (
  code       text primary key default upper(encode(gen_random_bytes(4), 'hex')),
  group_id   uuid not null references public.tt_groups(id) on delete cascade,
  note       text,
  scopes     text[] not null default '{}',
  uses       int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.tt_access  enable row level security;
alter table public.tt_invites enable row level security;
drop policy if exists "tt_access_lire"    on public.tt_access;
drop policy if exists "tt_access_ajouter" on public.tt_access;
drop policy if exists "tt_access_retirer" on public.tt_access;
create policy "tt_access_lire"    on public.tt_access for select to authenticated using (public.tt_is_owner(group_id) or user_id = auth.uid());
create policy "tt_access_ajouter" on public.tt_access for insert to authenticated with check (public.tt_is_owner(group_id));
create policy "tt_access_retirer" on public.tt_access for delete to authenticated using (public.tt_is_owner(group_id));
drop policy if exists "tt_invites_createur" on public.tt_invites;
create policy "tt_invites_createur" on public.tt_invites for all to authenticated using (public.tt_is_owner(group_id)) with check (public.tt_is_owner(group_id));

-- 3. Qui voit quoi
create or replace function public.tt_can_see(g uuid, p text, pays text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tt_is_owner(g) or exists (
    select 1 from public.tt_access a where a.group_id = g and a.user_id = auth.uid() and (
      (p like 'carnets/%' and a.scope = 'paysall:' || coalesce(pays, ''))
      or (a.scope = 'carnet:' || p and exists (select 1 from public.tt_access b
            where b.group_id = g and b.user_id = auth.uid() and b.scope = 'pays:' || coalesce(pays, '')))
      or (p like 'pays/%' and a.scope = 'pays:' || split_part(p, '/', 2))))
$$;
grant execute on function public.tt_can_see(uuid, text, text) to authenticated;

drop policy if exists "tt_group_docs_lire"      on public.tt_group_docs;
drop policy if exists "tt_group_docs_creer"     on public.tt_group_docs;
drop policy if exists "tt_group_docs_modifier"  on public.tt_group_docs;
drop policy if exists "tt_group_docs_supprimer" on public.tt_group_docs;
create policy "tt_group_docs_lire" on public.tt_group_docs for select to authenticated
  using (public.tt_is_member(group_id) and public.tt_can_see(group_id, path, data ->> 'pays'));
create policy "tt_group_docs_creer" on public.tt_group_docs for insert to authenticated
  with check (public.tt_is_owner(group_id) or (public.tt_is_member(group_id) and path like 'carnets/%' and public.tt_doc_exists(group_id, path)
    and not deleted and (data ->> '_trash') is null and public.tt_can_see(group_id, path, data ->> 'pays')));
create policy "tt_group_docs_modifier" on public.tt_group_docs for update to authenticated
  using (public.tt_is_member(group_id) and (public.tt_is_owner(group_id) or (path like 'carnets/%' and (data ->> '_trash') is null and public.tt_can_see(group_id, path, data ->> 'pays'))))
  with check (public.tt_is_member(group_id) and (public.tt_is_owner(group_id) or (path like 'carnets/%' and not deleted and (data ->> '_trash') is null and public.tt_can_see(group_id, path, data ->> 'pays'))));
create policy "tt_group_docs_supprimer" on public.tt_group_docs for delete to authenticated
  using (public.tt_is_owner(group_id));

-- un membre ne peut pas changer un carnet de destination
create or replace function public.tt_keep_pays() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.tt_is_owner(new.group_id) and new.path like 'carnets/%' and old.data is not null and new.data is not null then
    new.data := jsonb_set(new.data, '{pays}', coalesce(old.data -> 'pays', 'null'::jsonb));
  end if;
  return new;
end $$;
drop trigger if exists tt_keep_pays on public.tt_group_docs;
create trigger tt_keep_pays before update on public.tt_group_docs for each row execute function public.tt_keep_pays();

-- 4. Rejoindre avec une invitation (accès choisis) ou avec l'ancien code du groupe (aucun accès : à régler ensuite)
create or replace function public.tt_join_group(p_code text)
returns setof public.tt_groups language plpgsql security definer set search_path = public as $$
declare g public.tt_groups; inv public.tt_invites; c text;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  c := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  select * into inv from public.tt_invites where code = c;
  if found then select * into g from public.tt_groups where id = inv.group_id;
  else select * into g from public.tt_groups where code = c; end if;
  if g.id is null then raise exception 'Code d''invitation inconnu'; end if;
  insert into public.tt_members (group_id, user_id, email, name) values (g.id, auth.uid(), auth.jwt() ->> 'email', auth.jwt() -> 'user_metadata' ->> 'name')
    on conflict (group_id, user_id) do nothing;
  if inv.code is not null then
    insert into public.tt_access (group_id, user_id, scope) select g.id, auth.uid(), s from unnest(inv.scopes) s on conflict do nothing;
    update public.tt_invites set uses = uses + 1 where code = inv.code;
  end if;
  return next g;
end $$;

-- 5. Les membres actuels gardent l'accès à la Thaïlande (tous ses carnets et son Détente)
insert into public.tt_access (group_id, user_id, scope)
select m.group_id, m.user_id, s from public.tt_members m join public.tt_groups g on g.id = m.group_id
  cross join unnest(array['pays:thailande', 'paysall:thailande', 'detente:thailande']) s
where m.user_id <> g.owner on conflict do nothing;
