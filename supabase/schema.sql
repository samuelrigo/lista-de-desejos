create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  url text not null default '',
  image text not null default '',
  note text not null default '',
  price numeric(12, 2) check (price is null or price >= 0),
  priority smallint not null default 2 check (priority between 1 and 3),
  received boolean not null default false,
  reserved_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  deleted_at timestamptz
);

create index if not exists items_owner_idx on public.items (owner) where deleted_at is null;

alter table public.profiles enable row level security;
alter table public.items enable row level security;
