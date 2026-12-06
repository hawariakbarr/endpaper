-- Dual-format ebook storage: retain Source PDF metadata and per-format bookmark alongside converted EPUB.

alter table public.books
  add column if not exists source_pdf_file_name text,
  add column if not exists source_pdf_size_bytes bigint,
  add column if not exists source_pdf_bookmark text;
