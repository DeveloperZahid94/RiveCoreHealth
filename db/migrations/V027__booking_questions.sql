-- =============================================================================
-- V027: questions of the clinic in the online booking (docs 5.3). They are a setting; the answers stay with the appointment.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '027') THEN
        RAISE EXCEPTION 'Migration V027 is already applied';
    END IF;
END $$;

ALTER TABLE sched.appointments
    -- [{"question": "Is this your first visit?", "answer": "Yes"}], in the words of that day.
    ADD COLUMN answers jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(answers) = 'array' AND length(answers::text) <= 20000);

INSERT INTO meta.schema_migrations (version, name) VALUES ('027', 'booking_questions');
COMMIT;
