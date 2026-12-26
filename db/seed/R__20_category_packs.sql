-- =============================================================================
-- Specialties, and the services each kind of clinic starts with (docs 1.5). Idempotent.
-- A change here reaches new clinics only: existing ones keep their own copy.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO clinic.specialties (code, name) VALUES
    ('general_practice', 'General practice'), ('internal_medicine', 'Internal medicine'), ('paediatrics', 'Paediatrics'),
    ('dermatology', 'Dermatology'), ('ent', 'Ear, nose and throat'), ('ophthalmology', 'Ophthalmology'), ('gynaecology', 'Gynaecology'),
    ('cardiology', 'Cardiology'), ('orthopaedics', 'Orthopaedics'), ('psychiatry', 'Psychiatry'), ('physiotherapy', 'Physiotherapy'),
    ('general_dentistry', 'General dentistry'), ('orthodontics', 'Orthodontics'), ('endodontics', 'Endodontics'), ('periodontics', 'Periodontics'),
    ('oral_surgery', 'Oral surgery'), ('paediatric_dentistry', 'Paediatric dentistry'), ('prosthodontics', 'Prosthodontics')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name;

INSERT INTO clinic.pack_services (category_code, position, group_name, name, duration_min) VALUES
    ('general_practice', 1, 'Consultations', 'Consultation', 15),
    ('general_practice', 2, 'Consultations', 'Follow-up', 10),
    ('general_practice', 3, 'Consultations', 'Health check', 30),
    ('general_practice', 4, 'Consultations', 'Medical certificate', 10),
    ('general_practice', 5, 'Procedures', 'Vaccination', 10),
    ('general_practice', 6, 'Procedures', 'Wound dressing', 15),
    ('general_practice', 7, 'Procedures', 'Injection', 10),
    ('general_practice', 8, 'Procedures', 'ECG', 20),
    ('dental', 1, 'Examinations', 'Dental examination', 20),
    ('dental', 2, 'Examinations', 'Dental X-ray', 10),
    ('dental', 3, 'Preventive', 'Scaling and polishing', 30),
    ('dental', 4, 'Preventive', 'Fluoride treatment', 15),
    ('dental', 5, 'Restorative', 'Filling', 30),
    ('dental', 6, 'Restorative', 'Root canal treatment', 60),
    ('dental', 7, 'Restorative', 'Crown', 60),
    ('dental', 8, 'Surgery', 'Extraction', 30),
    ('dental', 9, 'Surgery', 'Surgical extraction', 60),
    ('dental', 10, 'Orthodontics', 'Orthodontic consultation', 30),
    ('dermatology', 1, 'Consultations', 'Skin consultation', 20),
    ('dermatology', 2, 'Consultations', 'Follow-up', 10),
    ('paediatrics', 1, 'Consultations', 'Child consultation', 20),
    ('paediatrics', 2, 'Consultations', 'Growth and development check', 30),
    ('paediatrics', 3, 'Procedures', 'Vaccination', 10),
    ('ent', 1, 'Consultations', 'ENT consultation', 20),
    ('ent', 2, 'Procedures', 'Ear cleaning', 15),
    ('eye', 1, 'Consultations', 'Eye examination', 30),
    ('eye', 2, 'Consultations', 'Follow-up', 15),
    ('gynaecology', 1, 'Consultations', 'Gynaecology consultation', 30),
    ('gynaecology', 2, 'Consultations', 'Antenatal visit', 20),
    ('physiotherapy', 1, 'Sessions', 'First assessment', 45),
    ('physiotherapy', 2, 'Sessions', 'Physiotherapy session', 30),
    ('custom', 1, 'Consultations', 'Consultation', 15),
    ('custom', 2, 'Consultations', 'Follow-up', 10)
ON CONFLICT (category_code, name) DO UPDATE SET position = EXCLUDED.position, group_name = EXCLUDED.group_name, duration_min = EXCLUDED.duration_min;

-- Clinics added before this file existed.
DO $$
DECLARE t uuid; c text;
BEGIN
    FOR t IN SELECT id FROM core.tenants x WHERE NOT EXISTS (SELECT 1 FROM core.number_sequences n WHERE n.tenant_id = x.id) LOOP
        PERFORM clinic.prepare_tenant(t);
        FOR c IN SELECT category_code FROM core.tenant_categories WHERE tenant_id = t LOOP PERFORM clinic.apply_pack(t, c); END LOOP;
    END LOOP;
END $$;

COMMIT;
