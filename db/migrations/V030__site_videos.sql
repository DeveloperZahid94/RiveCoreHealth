-- =============================================================================
-- V030: videos on the clinics' websites (docs 5.11, "Our work"). A video stands in the same collection
-- as the pictures; its still picture belongs to it and is not a picture of its own.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '030') THEN
        RAISE EXCEPTION 'Migration V030 is already applied';
    END IF;
END $$;
ALTER TABLE core.media_files DROP CONSTRAINT media_files_mime_check,
    ADD CONSTRAINT media_files_mime_check CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'video/mp4')),
    ADD CONSTRAINT media_files_video_check CHECK (mime <> 'video/mp4' OR used_as IS NULL OR used_as = 'site');
ALTER TABLE core.site_pictures ADD COLUMN poster_id uuid, -- of a video: what is seen before it plays
    ADD CONSTRAINT site_pictures_poster_fkey FOREIGN KEY (tenant_id, poster_id) REFERENCES core.media_files (tenant_id, id) DEFERRABLE; -- a clinic is deleted and restored as a whole
CREATE INDEX site_pictures_poster_idx ON core.site_pictures (tenant_id, poster_id) WHERE poster_id IS NOT NULL;
INSERT INTO meta.schema_migrations (version, name) VALUES ('030', 'site_videos');
COMMIT;
