-- =============================================================================
-- V015  Pictures of the clinics' websites (docs 5.11). Which one stands where is in the clinic's
--       settings, section "site", together with the sections and words.
-- =============================================================================
ALTER TABLE core.media_files DROP CONSTRAINT media_files_used_as_check,
    ADD CONSTRAINT media_files_used_as_check CHECK (used_as IN ('document', 'photo', 'logo', 'signature', 'staff_photo', 'site'));
-- Empty: the platform team added it for the clinic. Only pictures of the website can come from there.
ALTER TABLE core.media_files ALTER COLUMN created_by DROP NOT NULL,
    ADD CONSTRAINT media_files_by_whom_check CHECK (created_by IS NOT NULL OR used_as IS NULL OR used_as = 'site');

-- Everything in here may be shown to anybody: a picture is put here to be published.
CREATE TABLE core.site_pictures (
    tenant_id  uuid        NOT NULL,
    file_id    uuid        NOT NULL,
    alt        text        NOT NULL DEFAULT '' CHECK (length(alt) <= 160), -- for people who do not see it
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, file_id),
    FOREIGN KEY (tenant_id, file_id) REFERENCES core.media_files (tenant_id, id)
);
CALL core.isolate_table('core.site_pictures');
GRANT SELECT, INSERT, UPDATE, DELETE ON core.site_pictures TO rivecore_exec;
