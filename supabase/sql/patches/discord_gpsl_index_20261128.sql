-- GPSL Index message ids, kept beside the Discord Index rows.
-- Safe to re-run. The daily channel-index job posts both.

ALTER TABLE public.gpsl_discord_channel_index_settings
  ADD COLUMN IF NOT EXISTS site_message_ids text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS site_content_hash text;

NOTIFY pgrst, 'reload schema';
