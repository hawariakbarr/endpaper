-- ==============================================================================
-- Ex Libris, Mila - Supabase Postgres Schema & Storage Setup
-- Run this SQL in your Supabase SQL Editor before deploying to production.
-- ==============================================================================

create table if not exists public.books (
  id text primary key,
  title text not null,
  subtitle text,
  authors jsonb not null default '[]'::jsonb,
  synopsis text not null default '',
  published_year integer,
  page_count integer,
  isbn text,
  language text default 'en',
  categories jsonb not null default '[]'::jsonb,
  cover_url text,
  spine_color text not null default '#263B59',
  spine_text_color text not null default '#F4F2ED',
  status text not null default 'want_to_read'
    check (status in ('reading', 'finished', 'want_to_read', 'paused')),
  format text not null default 'physical'
    check (format in ('physical', 'kindle', 'both')),
  is_favorite boolean not null default false,
  is_personal_journal boolean not null default false,
  progress_mode text not null default 'pages'
    check (progress_mode in ('pages', 'percent')),
  current_page integer not null default 0,
  percent_complete integer not null default 0,
  rating integer check (rating is null or (rating >= 1 and rating <= 5)),
  started_at text,
  finished_at text,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.journal_pages (
  id text primary key,
  book_id text not null references public.books(id) on delete cascade,
  page_number integer not null default 1,
  entry_date text not null,
  title text not null default '',
  paper_style text not null default 'plain'
    check (paper_style in ('plain', 'dots', 'ruled')),
  body_text text not null default '',
  ink_strokes jsonb not null default '[]'::jsonb,
  spatial_notes jsonb not null default '[]'::jsonb,
  quotes jsonb not null default '[]'::jsonb,
  mood text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_journal_pages_book_id
  on public.journal_pages(book_id, page_number);

create table if not exists public.reading_sessions (
  id text primary key,
  book_id text not null references public.books(id) on delete cascade,
  session_date text not null,
  pages_delta integer not null default 0,
  percent_delta integer not null default 0,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_reading_sessions_date
  on public.reading_sessions(session_date desc);

create table if not exists public.library_settings (
  id text primary key default 'mila',
  yearly_goal integer not null default 24,
  birthday_letter_seen boolean not null default false,
  theme text not null default 'paper' check (theme in ('paper', 'night')),
  updated_at timestamptz not null default now()
);

-- Storage bucket for cached book covers and optional ink snapshots
insert into storage.buckets (id, name, public)
values ('book-assets', 'book-assets', true)
on conflict (id) do nothing;

-- Public read access for cached cover images in book-assets
drop policy if exists "Public read book-assets" on storage.objects;
create policy "Public read book-assets"
  on storage.objects for select
  using (bucket_id = 'book-assets');
