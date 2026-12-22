-- Travel & Trip : table des carnets, une ligne par document, visible seulement par son propriétaire.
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
