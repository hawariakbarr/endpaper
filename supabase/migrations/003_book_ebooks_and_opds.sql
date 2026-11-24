-- Ex Libris, Mila — Built-in EPUB/PDF Reader Metadata, Private Ebooks Bucket & Personal OPDS Connector
-- Safe to run idempotently on top of 001_initial_schema.sql and 002_reading_sessions_duration.sql.

alter table public.books
  add column if not exists ebook_format text,
  add column if not exists ebook_file_name text,
  add column if not exists ebook_size_bytes integer,
  add column if not exists ebook_bookmark text,
  add column if not exists ebook_source_label text;

alter table public.library_settings
  add column if not exists opds_url text;

-- Private storage bucket for Mila's EPUB/PDF files (accessed exclusively via server service role)
insert into storage.buckets (id, name, public)
values ('ebooks', 'ebooks', false)
on conflict (id) do nothing;
