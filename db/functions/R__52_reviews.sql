-- =============================================================================
-- Reviews (docs 5.12): a patient writes one after a visit, somebody who runs the clinic decides, the website shows
-- it. Owned by rivecore_exec; the website reads them through core.reviews_shown.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE rivecore_exec;

-- One review for each visit that took place, for half a year. Written again, it waits again.
CREATE OR REPLACE FUNCTION portal.review_save(p_appointment uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE; v uuid;
BEGIN
    PERFORM core.assert_portal(true);
    a := core.portal_take(p_appointment);
    IF NOT core.reviewable(a) THEN RAISE EXCEPTION 'You can write a review after your visit' USING ERRCODE = 'RC422', HINT = 'status_changed'; END IF;
    INSERT INTO patient.reviews (tenant_id, patient_id, appointment_id, stars, comment, show_name)
    VALUES (a.tenant_id, a.patient_id, a.id, (p_data ->> 'stars')::int, nullif(btrim(p_data ->> 'comment'), ''), (p_data ->> 'showName')::boolean)
    ON CONFLICT (tenant_id, appointment_id) DO UPDATE SET stars = excluded.stars, comment = excluded.comment, show_name = excluded.show_name, status = 'waiting', reply = NULL, decided_by = NULL, decided_at = NULL
    RETURNING id INTO v;
    PERFORM core.audit('review.sent', 'review', v);
    PERFORM core.emit('review.changed', '{}');
END $$;

CREATE OR REPLACE FUNCTION app.review_list(p_status text, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_permission('branch.all');
    RETURN jsonb_build_object('total', (SELECT count(*) FROM patient.reviews WHERE tenant_id = v_t AND (p_status IS NULL OR status = p_status)),
        'waiting', (SELECT count(*) FROM patient.reviews WHERE tenant_id = v_t AND status = 'waiting'),
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'stars', r.stars, 'comment', r.comment, 'status', r.status, 'reply', r.reply, 'patient', p.full_name, 'shownAs', core.review_name(p.full_name, r.show_name),
                                   'visitDay', (a.starts_at AT TIME ZONE b.timezone)::date, 'at', r.updated_at) ORDER BY r.status = 'waiting' DESC, r.id DESC), '[]')
                   FROM (SELECT * FROM patient.reviews WHERE tenant_id = v_t AND (p_status IS NULL OR status = p_status) ORDER BY status = 'waiting' DESC, id DESC LIMIT 25 OFFSET greatest(p_offset, 0)) r
                   JOIN patient.patients p ON p.tenant_id = v_t AND p.id = r.patient_id JOIN sched.appointments a ON a.tenant_id = v_t AND a.id = r.appointment_id JOIN core.branches b ON b.id = a.branch_id));
END $$;

-- On the website, or not. With an answer of the clinic under it.
CREATE OR REPLACE FUNCTION app.review_decide(p_id uuid, p_version int, p_publish boolean, p_reply text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_clinic_settings();
    UPDATE patient.reviews SET status = CASE WHEN p_publish THEN 'published' ELSE 'hidden' END, reply = nullif(btrim(p_reply), ''), decided_by = core.current_user_id(), decided_at = now()
     WHERE tenant_id = core.current_tenant() AND id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM patient.reviews WHERE tenant_id = core.current_tenant() AND id = p_id), 'review'); END IF;
    PERFORM core.audit(CASE WHEN p_publish THEN 'review.published' ELSE 'review.hidden' END, 'review', p_id);
    PERFORM core.emit('review.changed', '{}');
END $$;

COMMIT;
