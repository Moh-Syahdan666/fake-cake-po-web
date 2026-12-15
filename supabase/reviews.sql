-- Curated customer reviews. Only published reviews are public; no sample reviews.
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  comment text not null check (char_length(btrim(comment)) between 1 and 600),
  taste_rating smallint not null check (taste_rating between 1 and 5),
  texture_rating smallint not null check (texture_rating between 1 and 5),
  delivery_rating smallint not null check (delivery_rating between 1 and 5),
  published boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists reviews_public_order on public.reviews(sort,created_at desc,id) where published;
alter table public.reviews enable row level security;
revoke all on public.reviews from public,anon,authenticated;
grant select on public.reviews to anon,authenticated;
grant insert,update,delete on public.reviews to authenticated;
drop policy if exists reviews_public_read on public.reviews;
create policy reviews_public_read on public.reviews for select to anon,authenticated using(published);
drop policy if exists reviews_admin_all on public.reviews;
create policy reviews_admin_all on public.reviews for all to authenticated
  using((select public.is_admin())) with check((select public.is_admin()));
