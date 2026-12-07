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
