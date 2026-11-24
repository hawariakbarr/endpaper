-- ==============================================================================
-- Ex Libris, Mila - Migration 002: Timed Reading Sessions Duration
-- Run in Supabase SQL Editor after 001_initial_schema.sql.
-- ==============================================================================

alter table public.reading_sessions
  add column if not exists duration_seconds integer not null default 0;
