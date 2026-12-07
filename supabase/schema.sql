-- =============================================================================
-- Personal OS · Esquema Supabase (Fase 1: Modo Estudio)
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query → Run
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- Utilidad: updated_at automático
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Asignaturas
-- -----------------------------------------------------------------------------
create table if not exists public.subjects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  color       text not null default '#0A84FF',
  icon        text not null default 'book-open',
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists subjects_user_idx on public.subjects (user_id, position);

drop trigger if exists subjects_updated_at on public.subjects;
create trigger subjects_updated_at
  before update on public.subjects
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Apuntes (Markdown + LaTeX)
-- -----------------------------------------------------------------------------
create table if not exists public.notes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id  uuid not null references public.subjects (id) on delete cascade,
  title       text not null default 'Sin título',
  content     text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists notes_subject_idx on public.notes (subject_id, updated_at desc);

drop trigger if exists notes_updated_at on public.notes;
create trigger notes_updated_at
  before update on public.notes
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- PDFs (metadatos; el binario vive en Storage → bucket "pdfs")
-- -----------------------------------------------------------------------------
create table if not exists public.pdf_documents (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id    uuid not null references public.subjects (id) on delete cascade,
  name          text not null,
  size          bigint not null default 0,
  storage_path  text not null unique,
  created_at    timestamptz not null default now()
);

create index if not exists pdf_documents_subject_idx on public.pdf_documents (subject_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Row Level Security: cada usuario solo ve lo suyo
-- -----------------------------------------------------------------------------
alter table public.subjects      enable row level security;
alter table public.notes         enable row level security;
alter table public.pdf_documents enable row level security;

drop policy if exists "subjects_owner" on public.subjects;
create policy "subjects_owner" on public.subjects
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "notes_owner" on public.notes;
create policy "notes_owner" on public.notes
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "pdf_documents_owner" on public.pdf_documents;
create policy "pdf_documents_owner" on public.pdf_documents
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- Storage: bucket privado "pdfs" con ruta <user_id>/<subject_id>/<pdf_id>.pdf
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pdfs', 'pdfs', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "pdfs_select_own" on storage.objects;
create policy "pdfs_select_own" on storage.objects
  for select using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "pdfs_insert_own" on storage.objects;
create policy "pdfs_insert_own" on storage.objects
  for insert with check (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "pdfs_update_own" on storage.objects;
create policy "pdfs_update_own" on storage.objects
  for update using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "pdfs_delete_own" on storage.objects;
create policy "pdfs_delete_own" on storage.objects
  for delete using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);

-- =============================================================================
-- Fase 2 · Modo Economía (Cuentas, Cartera y Movimientos)
-- =============================================================================

create table if not exists public.accounts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  type        text not null default 'checking' check (type in ('checking', 'savings', 'cash')),
  balance     numeric(14, 2) not null default 0,
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists accounts_user_idx on public.accounts (user_id, position);

drop trigger if exists accounts_updated_at on public.accounts;
create trigger accounts_updated_at
  before update on public.accounts
  for each row execute function public.set_updated_at();

create table if not exists public.portfolio_positions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ticker         text not null check (char_length(ticker) between 1 and 24),
  name           text not null check (char_length(name) between 1 and 140),
  category       text not null default 'other' check (category in ('vanguard_all_cap', 'nasdaq_100', 'gold', 'emerging_markets', 'other')),
  shares         numeric(18, 6) not null default 0 check (shares >= 0),
  avg_buy_price  numeric(14, 4) not null default 0 check (avg_buy_price >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists portfolio_positions_user_idx on public.portfolio_positions (user_id, created_at);

drop trigger if exists portfolio_positions_updated_at on public.portfolio_positions;
create trigger portfolio_positions_updated_at
  before update on public.portfolio_positions
  for each row execute function public.set_updated_at();

create table if not exists public.transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id  uuid references public.accounts (id) on delete set null,
  type        text not null check (type in ('expense', 'income')),
  amount      numeric(14, 2) not null check (amount >= 0),
  category    text not null default 'Otros',
  date        date not null default current_date,
  note        text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists transactions_user_date_idx on public.transactions (user_id, date desc, created_at desc);

alter table public.accounts            enable row level security;
alter table public.portfolio_positions enable row level security;
alter table public.transactions        enable row level security;

drop policy if exists "accounts_owner" on public.accounts;
create policy "accounts_owner" on public.accounts
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "portfolio_positions_owner" on public.portfolio_positions;
create policy "portfolio_positions_owner" on public.portfolio_positions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "transactions_owner" on public.transactions;
create policy "transactions_owner" on public.transactions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =============================================================================
-- Fase 3 · Morning Briefing (Caché diaria y Preferencias de fuentes)
-- =============================================================================

create table if not exists public.daily_briefings (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  briefing_date     date not null,
  executive_summary text not null default '',
  items             jsonb not null default '[]'::jsonb,
  ai_generated      boolean not null default false,
  model             text,
  notice            text,
  sources_used      integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, briefing_date)
);

create index if not exists daily_briefings_user_date_idx
  on public.daily_briefings (user_id, briefing_date desc);

drop trigger if exists daily_briefings_updated_at on public.daily_briefings;
create trigger daily_briefings_updated_at
  before update on public.daily_briefings
  for each row execute function public.set_updated_at();

create table if not exists public.briefing_preferences (
  user_id            uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  enabled_categories text[] not null default array[
    'Geopolítica',
    'Política',
    'Economía',
    'Tecnología',
    'Ciencia',
    'Matemáticas',
    'Filosofía'
  ],
  disabled_feed_ids  text[] not null default '{}',
  custom_feeds       jsonb not null default '[]'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

drop trigger if exists briefing_preferences_updated_at on public.briefing_preferences;
create trigger briefing_preferences_updated_at
  before update on public.briefing_preferences
  for each row execute function public.set_updated_at();

alter table public.daily_briefings      enable row level security;
alter table public.briefing_preferences enable row level security;

drop policy if exists "daily_briefings_owner" on public.daily_briefings;
create policy "daily_briefings_owner" on public.daily_briefings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "briefing_preferences_owner" on public.briefing_preferences;
create policy "briefing_preferences_owner" on public.briefing_preferences
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- Permisos explícitos para roles de PostgREST (proyectos Supabase con grants restringidos)
-- -----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on table
  public.subjects,
  public.notes,
  public.pdf_documents,
  public.accounts,
  public.portfolio_positions,
  public.transactions,
  public.daily_briefings,
  public.briefing_preferences
  to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
