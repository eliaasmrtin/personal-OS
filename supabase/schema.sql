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
set search_path = ''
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
  for update
  using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'pdfs' and (storage.foldername(name))[1] = auth.uid()::text);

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

-- =============================================================================
-- Fase 5A · Sistema de Flashcards estilo RemNote + Repetición Espaciada (FSRS)
-- =============================================================================

create table if not exists public.flashcards (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id     uuid not null references public.subjects (id) on delete cascade,
  note_id        uuid references public.notes (id) on delete cascade,
  source_hash    text,
  card_type      text not null default 'manual' check (
    card_type in (
      'basic_forward', 'basic_reverse', 'bidirectional',
      'concept', 'descriptor', 'multiline', 'cloze', 'image_occlusion', 'manual'
    )
  ),
  front          text not null,
  back           text not null,
  parent_context text not null default '',
  tags           text[] not null default '{}',
  image_occlusion jsonb,
  archived       boolean not null default false,
  due_at         timestamptz not null default now(),
  stability      double precision not null default 0,
  difficulty     double precision not null default 0,
  reps           integer not null default 0,
  lapses         integer not null default 0,
  state          text not null default 'new' check (state in ('new', 'learning', 'review', 'relearning')),
  last_review    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists flashcards_user_due_idx
  on public.flashcards (user_id, archived, due_at);
create index if not exists flashcards_subject_idx
  on public.flashcards (subject_id, archived);
create index if not exists flashcards_note_hash_idx
  on public.flashcards (note_id, source_hash);

drop trigger if exists flashcards_updated_at on public.flashcards;
create trigger flashcards_updated_at
  before update on public.flashcards
  for each row execute function public.set_updated_at();

create table if not exists public.flashcard_reviews (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  flashcard_id   uuid references public.flashcards (id) on delete set null,
  subject_id     uuid not null references public.subjects (id) on delete cascade,
  rating         smallint not null check (rating between 1 and 4),
  prev_state     text not null check (prev_state in ('new', 'learning', 'review', 'relearning')),
  next_state     text not null check (next_state in ('new', 'learning', 'review', 'relearning')),
  interval_days  double precision not null default 0,
  reviewed_at    timestamptz not null default now()
);

create index if not exists flashcard_reviews_user_date_idx
  on public.flashcard_reviews (user_id, reviewed_at desc);

create table if not exists public.study_stats (
  user_id         uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  current_streak  integer not null default 0,
  longest_streak  integer not null default 0,
  last_study_date date,
  total_reviews   integer not null default 0,
  today_reviews   integer not null default 0,
  today_date      date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

drop trigger if exists study_stats_updated_at on public.study_stats;
create trigger study_stats_updated_at
  before update on public.study_stats
  for each row execute function public.set_updated_at();

alter table public.flashcards        enable row level security;
alter table public.flashcard_reviews enable row level security;
alter table public.study_stats       enable row level security;

drop policy if exists "flashcards_owner" on public.flashcards;
create policy "flashcards_owner" on public.flashcards
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "flashcard_reviews_owner" on public.flashcard_reviews;
create policy "flashcard_reviews_owner" on public.flashcard_reviews
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "study_stats_owner" on public.study_stats;
create policy "study_stats_owner" on public.study_stats
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =============================================================================
-- Fase 5B · Oclusión de Imágenes + Gestor de Exámenes (Clases y PAU)
-- =============================================================================

-- Migración idempotente si `flashcards` ya existía desde Fase 5A
alter table public.flashcards
  add column if not exists image_occlusion jsonb;

alter table public.flashcards
  drop constraint if exists flashcards_card_type_check;

alter table public.flashcards
  add constraint flashcards_card_type_check check (
    card_type in (
      'basic_forward', 'basic_reverse', 'bidirectional',
      'concept', 'descriptor', 'multiline', 'cloze', 'image_occlusion', 'manual'
    )
  );

create table if not exists public.exams (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title             text not null check (char_length(title) between 1 and 160),
  modality          text not null default 'course' check (modality in ('course', 'pau')),
  exam_date         date not null,
  exam_time         text,
  subject_ids       uuid[] not null default '{}',
  note_ids          uuid[] not null default '{}',
  tags              text[] not null default '{}',
  calendar_event_id text,
  notes             text not null default '',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists exams_user_date_idx
  on public.exams (user_id, exam_date asc);

drop trigger if exists exams_updated_at on public.exams;
create trigger exams_updated_at
  before update on public.exams
  for each row execute function public.set_updated_at();

alter table public.exams enable row level security;

drop policy if exists "exams_owner" on public.exams;
create policy "exams_owner" on public.exams
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Storage: bucket privado "flashcard-images" con ruta <user_id>/<subject_id>/<image_id>.<ext>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'flashcard-images',
  'flashcard-images',
  false,
  15728640,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

drop policy if exists "flashcard_images_select_own" on storage.objects;
create policy "flashcard_images_select_own" on storage.objects
  for select using (bucket_id = 'flashcard-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "flashcard_images_insert_own" on storage.objects;
create policy "flashcard_images_insert_own" on storage.objects
  for insert with check (bucket_id = 'flashcard-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "flashcard_images_update_own" on storage.objects;
create policy "flashcard_images_update_own" on storage.objects
  for update
  using (bucket_id = 'flashcard-images' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'flashcard-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "flashcard_images_delete_own" on storage.objects;
create policy "flashcard_images_delete_own" on storage.objects
  for delete using (bucket_id = 'flashcard-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- =============================================================================
-- Carpetas dentro de Asignaturas (Modo Estudio)
-- =============================================================================

create table if not exists public.study_folders (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id  uuid not null references public.subjects (id) on delete cascade,
  parent_id   uuid references public.study_folders (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists study_folders_subject_idx
  on public.study_folders (subject_id, parent_id, position);

drop trigger if exists study_folders_updated_at on public.study_folders;
create trigger study_folders_updated_at
  before update on public.study_folders
  for each row execute function public.set_updated_at();

alter table public.study_folders enable row level security;

drop policy if exists "study_folders_owner" on public.study_folders;
create policy "study_folders_owner" on public.study_folders
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.notes
  add column if not exists folder_id uuid references public.study_folders (id) on delete set null;

alter table public.pdf_documents
  add column if not exists folder_id uuid references public.study_folders (id) on delete set null;

create index if not exists notes_folder_idx on public.notes (folder_id);
create index if not exists pdf_documents_folder_idx on public.pdf_documents (folder_id);

-- =============================================================================
-- Fase 5C · Notificaciones Push (Recordatorios de Flashcards)
-- =============================================================================

create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint     text not null,
  p256dh       text not null,
  auth         text not null,
  device_label text not null default 'Dispositivo',
  platform     text not null default 'desktop' check (platform in ('mobile', 'desktop', 'tablet')),
  user_agent   text not null default '',
  last_used_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (user_id, endpoint)
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id, updated_at desc);

drop trigger if exists push_subscriptions_updated_at on public.push_subscriptions;
create trigger push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

create table if not exists public.notification_preferences (
  user_id           uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  enabled           boolean not null default true,
  reminder_times    text[] not null default array['10:00', '20:00'],
  days_of_week      smallint[] not null default array[0, 1, 2, 3, 4, 5, 6],
  timezone          text not null default 'Europe/Madrid',
  only_when_due     boolean not null default true,
  streak_protection boolean not null default true,
  last_sent_slot    text,
  last_sent_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

drop trigger if exists notification_preferences_updated_at on public.notification_preferences;
create trigger notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions       enable row level security;
alter table public.notification_preferences enable row level security;

drop policy if exists "push_subscriptions_owner" on public.push_subscriptions;
create policy "push_subscriptions_owner" on public.push_subscriptions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "notification_preferences_owner" on public.notification_preferences;
create policy "notification_preferences_owner" on public.notification_preferences
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =============================================================================
-- Memoria Persistente de IA (ai_memories)
-- =============================================================================

create table if not exists public.ai_memories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category    text not null default 'preferencias' check (category in ('perfil', 'estudios', 'economia', 'preferencias')),
  content     text not null check (char_length(content) between 1 and 1000),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists ai_memories_user_active_idx
  on public.ai_memories (user_id, active, updated_at desc);

drop trigger if exists ai_memories_updated_at on public.ai_memories;
create trigger ai_memories_updated_at
  before update on public.ai_memories
  for each row execute function public.set_updated_at();

alter table public.ai_memories enable row level security;

drop policy if exists "ai_memories_owner" on public.ai_memories;
create policy "ai_memories_owner" on public.ai_memories
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =============================================================================
-- Fase 6B · Historial de Chats Persistente y Adjuntos Multimodales
-- =============================================================================

create table if not exists public.ai_conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  module      text not null check (module in ('global', 'estudio', 'economia', 'briefing', 'agenda')),
  context_id  text,
  title       text not null default 'Nueva conversación' check (char_length(title) between 1 and 200),
  model_id    text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists ai_conversations_user_module_idx
  on public.ai_conversations (user_id, module, updated_at desc);

drop trigger if exists ai_conversations_updated_at on public.ai_conversations;
create trigger ai_conversations_updated_at
  before update on public.ai_conversations
  for each row execute function public.set_updated_at();

create table if not exists public.ai_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role            text not null check (role in ('user', 'assistant')),
  content         text not null default '',
  attachments     jsonb not null default '[]'::jsonb,
  model_used      text,
  created_at      timestamptz not null default now()
);

create index if not exists ai_messages_conv_created_idx
  on public.ai_messages (conversation_id, created_at asc);

alter table public.ai_conversations enable row level security;
alter table public.ai_messages      enable row level security;

drop policy if exists "ai_conversations_owner" on public.ai_conversations;
create policy "ai_conversations_owner" on public.ai_conversations
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "ai_messages_owner" on public.ai_messages;
create policy "ai_messages_owner" on public.ai_messages
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Storage: bucket privado "ai-attachments" con ruta <user_id>/<conversation_id>/<file_id>.<ext>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ai-attachments',
  'ai-attachments',
  false,
  26214400,
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
    'text/markdown',
    'text/csv'
  ]
)
on conflict (id) do nothing;

drop policy if exists "ai_attachments_select_own" on storage.objects;
create policy "ai_attachments_select_own" on storage.objects
  for select using (bucket_id = 'ai-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "ai_attachments_insert_own" on storage.objects;
create policy "ai_attachments_insert_own" on storage.objects
  for insert with check (bucket_id = 'ai-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "ai_attachments_update_own" on storage.objects;
create policy "ai_attachments_update_own" on storage.objects
  for update
  using (bucket_id = 'ai-attachments' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'ai-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "ai_attachments_delete_own" on storage.objects;
create policy "ai_attachments_delete_own" on storage.objects
  for delete using (bucket_id = 'ai-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- =============================================================================
-- Fase 7 · Anotaciones de PDF, Preferencias Sincronizadas y Cuota IA Diaria
-- =============================================================================

create table if not exists public.pdf_annotations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pdf_id      uuid not null references public.pdf_documents (id) on delete cascade,
  pages       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, pdf_id)
);

create index if not exists pdf_annotations_user_pdf_idx
  on public.pdf_annotations (user_id, pdf_id);

drop trigger if exists pdf_annotations_updated_at on public.pdf_annotations;
create trigger pdf_annotations_updated_at
  before update on public.pdf_annotations
  for each row execute function public.set_updated_at();

alter table public.pdf_annotations enable row level security;

drop policy if exists "pdf_annotations_owner" on public.pdf_annotations;
create policy "pdf_annotations_owner" on public.pdf_annotations
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.user_settings (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key         text not null check (key in ('dca_plan', 'flashcard_priorities', 'study_rhythm', 'academic_grades')),
  value       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.user_settings
  drop constraint if exists user_settings_key_check;

alter table public.user_settings
  add constraint user_settings_key_check
  check (key in ('dca_plan', 'flashcard_priorities', 'study_rhythm', 'academic_grades'));

drop trigger if exists user_settings_updated_at on public.user_settings;
create trigger user_settings_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();

alter table public.user_settings enable row level security;

drop policy if exists "user_settings_owner" on public.user_settings;
create policy "user_settings_owner" on public.user_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.ai_usage_daily (
  date_key      date primary key,
  request_count integer not null default 0,
  updated_at    timestamptz not null default now()
);

drop trigger if exists ai_usage_daily_updated_at on public.ai_usage_daily;
create trigger ai_usage_daily_updated_at
  before update on public.ai_usage_daily
  for each row execute function public.set_updated_at();

alter table public.ai_usage_daily enable row level security;

create or replace function public.increment_ai_usage_daily(p_date date, p_max integer)
returns table(allowed boolean, current_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.ai_usage_daily (date_key, request_count)
  values (p_date, 0)
  on conflict (date_key) do nothing;

  update public.ai_usage_daily
  set request_count = public.ai_usage_daily.request_count + 1
  where public.ai_usage_daily.date_key = p_date
    and public.ai_usage_daily.request_count < p_max
  returning public.ai_usage_daily.request_count into v_count;

  if v_count is not null then
    return query select true, v_count;
  end if;

  select public.ai_usage_daily.request_count into v_count
  from public.ai_usage_daily
  where public.ai_usage_daily.date_key = p_date;

  return query select false, coalesce(v_count, p_max);
end;
$$;

revoke all on function public.increment_ai_usage_daily(date, integer) from public, anon, authenticated;
grant execute on function public.increment_ai_usage_daily(date, integer) to service_role;

-- -----------------------------------------------------------------------------
-- Permisos explícitos para roles de PostgREST (proyectos Supabase con grants restringidos)
-- -----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on table
  public.subjects,
  public.study_folders,
  public.notes,
  public.pdf_documents,
  public.pdf_annotations,
  public.accounts,
  public.portfolio_positions,
  public.transactions,
  public.daily_briefings,
  public.briefing_preferences,
  public.flashcards,
  public.flashcard_reviews,
  public.study_stats,
  public.exams,
  public.push_subscriptions,
  public.notification_preferences,
  public.ai_memories,
  public.ai_conversations,
  public.ai_messages,
  public.user_settings
  to authenticated, service_role;
grant select, insert, update, delete on table public.ai_usage_daily to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
