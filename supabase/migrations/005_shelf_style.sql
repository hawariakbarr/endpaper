-- Add user-level Shelf Style preference to library_settings (decoupled from Theme)
ALTER TABLE library_settings
  ADD COLUMN IF NOT EXISTS shelf_style TEXT NOT NULL DEFAULT 'carousel';
