-- ==============================================================================
-- Ex Libris, Mila - Collections & Curated 14-Genre Taxonomy Migration
-- Additive migration preserving existing books, journal pages, and raw categories.
-- ==============================================================================

alter table public.books
  add column if not exists genre text;

alter table public.books
  drop constraint if exists books_genre_check;

alter table public.books
  add constraint books_genre_check
  check (
    genre is null or genre in (
      'Literary Fiction',
      'Japanese and Asian Lit',
      'Fantasy',
      'Romance',
      'Mystery and Thriller',
      'Sci-Fi',
      'Historical',
      'Manga and Comics',
      'Essays',
      'Self-Growth',
      'Poetry',
      'Non-Fiction',
      'Children and YA',
      'Other'
    )
  );

create table if not exists public.collections (
  id text primary key,
  name text not null,
  color text,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_collections_name_lower
  on public.collections (lower(name));

create table if not exists public.book_collections (
  book_id text not null references public.books(id) on delete cascade,
  collection_id text not null references public.collections(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (book_id, collection_id)
);

create index if not exists idx_book_collections_collection_id
  on public.book_collections(collection_id);
