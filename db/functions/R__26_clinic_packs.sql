-- =============================================================================
-- What a new clinic starts with. Used by onboarding (plat) and the seed; run as the
-- calling owner. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- Copies a category's services. Never changes what the clinic already has, also not an
-- archived service. Without prices: the clinic sets its own.
CREATE OR REPLACE FUNCTION clinic.apply_pack(p_tenant uuid, p_category text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO clinic.service_categories (tenant_id, name)
    SELECT p_tenant, group_name FROM clinic.pack_services WHERE category_code = p_category GROUP BY group_name ORDER BY min(position)
    ON CONFLICT DO NOTHING;
    INSERT INTO clinic.services (tenant_id, category_id, name, duration_min)
    SELECT p_tenant, c.id, s.name, s.duration_min
    FROM clinic.pack_services s JOIN clinic.service_categories c ON c.tenant_id = p_tenant AND lower(c.name) = lower(s.group_name)
    WHERE s.category_code = p_category
      AND NOT EXISTS (SELECT 1 FROM clinic.services x WHERE x.tenant_id = p_tenant AND lower(x.name) = lower(s.name))
    ORDER BY s.position;
END $$;

-- Document numbers and payment methods, once per clinic.
CREATE OR REPLACE FUNCTION clinic.prepare_tenant(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO core.number_sequences (tenant_id, kind, prefix) VALUES
        (p_tenant, 'patient', 'P-'), (p_tenant, 'invoice', 'INV-'), (p_tenant, 'receipt', 'RCT-'), (p_tenant, 'purchase_order', 'PO-');
    INSERT INTO bill.payment_methods (tenant_id, name, kind) VALUES
        (p_tenant, 'Cash', 'cash'), (p_tenant, 'Card', 'card'), (p_tenant, 'Bank transfer', 'transfer');
END $$;

COMMIT;
