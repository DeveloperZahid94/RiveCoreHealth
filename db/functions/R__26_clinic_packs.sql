-- =============================================================================
-- What a new clinic starts with. Used by onboarding (plat) and the seed; run as the
-- calling owner. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION clinic.apply_templates(p_tenant uuid, p_category text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- By the pack it came from, so a template the clinic renamed does not come back.
    WITH added AS (
        INSERT INTO emr.form_templates (tenant_id, name, category_code)
        SELECT p_tenant, t.name, t.category_code FROM clinic.pack_templates t
         WHERE t.category_code = p_category AND NOT EXISTS (SELECT 1 FROM emr.form_templates x WHERE x.tenant_id = p_tenant AND (x.category_code = p_category OR lower(x.name) = lower(t.name)))
         ORDER BY t.position RETURNING id, name)
    INSERT INTO emr.form_template_versions (tenant_id, template_id, number, definition)
    SELECT p_tenant, a.id, 1, t.definition FROM added a JOIN clinic.pack_templates t ON t.category_code = p_category AND t.name = a.name;
END $$;

-- Copies a category's services and clinical templates. Never changes what the clinic already has, also not an
-- archived service. Without prices: the clinic sets its own.
CREATE OR REPLACE FUNCTION clinic.apply_pack(p_tenant uuid, p_category text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO clinic.service_categories (tenant_id, name)
    SELECT p_tenant, group_name FROM clinic.pack_services WHERE category_code = p_category GROUP BY group_name ORDER BY min(position)
    ON CONFLICT DO NOTHING;
    INSERT INTO clinic.services (tenant_id, category_id, name, duration_min, chart_code)
    SELECT p_tenant, c.id, s.name, s.duration_min, s.chart_code
    FROM clinic.pack_services s JOIN clinic.service_categories c ON c.tenant_id = p_tenant AND lower(c.name) = lower(s.group_name)
    WHERE s.category_code = p_category
      AND NOT EXISTS (SELECT 1 FROM clinic.services x WHERE x.tenant_id = p_tenant AND lower(x.name) = lower(s.name))
    ORDER BY s.position;
    PERFORM clinic.apply_templates(p_tenant, p_category);
END $$;

-- Document numbers and payment methods, once per clinic.
CREATE OR REPLACE FUNCTION clinic.prepare_tenant(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO core.number_sequences (tenant_id, kind, prefix) VALUES
        (p_tenant, 'patient', 'P-'), (p_tenant, 'invoice', 'INV-'), (p_tenant, 'receipt', 'RCT-'), (p_tenant, 'purchase_order', 'PO-'), (p_tenant, 'prescription', 'RX-'), (p_tenant, 'credit_note', 'CN-');
    INSERT INTO bill.payment_methods (tenant_id, name, kind) VALUES
        (p_tenant, 'Cash', 'cash'), (p_tenant, 'Card', 'card'), (p_tenant, 'Bank transfer', 'transfer');
    INSERT INTO bill.expense_categories (tenant_id, code, name) VALUES
        (p_tenant, 'rent', 'Rent'), (p_tenant, 'salaries', 'Salaries'), (p_tenant, 'utilities', 'Utilities'), (p_tenant, 'supplies', 'Supplies'), (p_tenant, 'other', 'Other');
    INSERT INTO hr.leave_types (tenant_id, name, paid, days_per_year) VALUES (p_tenant, 'Annual leave', true, 12), (p_tenant, 'Sick leave', true, 8), (p_tenant, 'Unpaid leave', false, NULL);
END $$;

COMMIT;
