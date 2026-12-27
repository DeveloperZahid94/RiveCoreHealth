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

-- A list that the platform team changed in the console stays as it is.
INSERT INTO clinic.pack_services (category_code, position, group_name, name, duration_min)
SELECT x.* FROM (VALUES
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
    ('dental', 11, 'Preventive', 'Fissure sealant', 20),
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
) x (category_code, position, group_name, name, duration_min) JOIN core.clinic_categories c ON c.code = x.category_code AND c.edited_at IS NULL
ON CONFLICT (category_code, name) DO UPDATE SET position = EXCLUDED.position, group_name = EXCLUDED.group_name, duration_min = EXCLUDED.duration_min;
-- What the treatment leaves on the tooth chart.
UPDATE clinic.pack_services p SET chart_code = x.code FROM (VALUES ('Filling', 'filling'), ('Root canal treatment', 'root_canal'), ('Crown', 'crown'), ('Extraction', 'extracted'), ('Surgical extraction', 'extracted'), ('Fissure sealant', 'sealant')) x (name, code)
 WHERE p.category_code = 'dental' AND p.name = x.name AND NOT EXISTS (SELECT 1 FROM core.clinic_categories c WHERE c.code = 'dental' AND c.edited_at IS NOT NULL);

-- What is asked in a visit (EM-3, EM-11). Field types: text, long, number, choice, yes_no, date.
INSERT INTO clinic.pack_templates (category_code, position, name, definition) VALUES
    ('general_practice', 1, 'General visit',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "history_of_the_complaint", "label": "History of the complaint", "type": "long"}]}, {"title": "Examination", "fields": [{"key": "findings", "label": "Findings", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('general_practice', 2, 'Follow-up',
     '{"sections": [{"title": "Since the last visit", "fields": [{"key": "progress", "label": "Progress", "type": "long", "required": true}, {"key": "taking_the_medicines_as_agreed", "label": "Taking the medicines as agreed", "type": "choice", "options": ["Yes", "Partly", "No"]}]}, {"title": "Examination", "fields": [{"key": "findings", "label": "Findings", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('dental', 1, 'Dental examination',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "pain", "label": "Pain", "type": "choice", "options": ["None", "Mild", "Moderate", "Severe"]}]}, {"title": "Examination", "fields": [{"key": "outside_the_mouth", "label": "Outside the mouth", "type": "long"}, {"key": "soft_tissues", "label": "Soft tissues", "type": "long"}, {"key": "teeth", "label": "Teeth", "type": "long"}, {"key": "oral_hygiene", "label": "Oral hygiene", "type": "choice", "options": ["Good", "Fair", "Poor"]}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('dental', 2, 'Dental treatment',
     '{"sections": [{"title": "Treatment", "fields": [{"key": "teeth_treated", "label": "Teeth treated", "type": "text", "required": true}, {"key": "anaesthetic", "label": "Anaesthetic", "type": "text"}, {"key": "what_was_done", "label": "What was done", "type": "long", "required": true}, {"key": "materials", "label": "Materials", "type": "text"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('dermatology', 1, 'Skin visit',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "since_when", "label": "Since when", "type": "text"}]}, {"title": "Skin", "fields": [{"key": "where", "label": "Where", "type": "text"}, {"key": "appearance", "label": "Appearance", "type": "long"}, {"key": "itching", "label": "Itching", "type": "yes_no"}, {"key": "photo_taken", "label": "Photo taken", "type": "yes_no"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('paediatrics', 1, 'Child visit',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "told_by", "label": "Told by", "type": "text"}]}, {"title": "Child", "fields": [{"key": "feeding_and_appetite", "label": "Feeding and appetite", "type": "text"}, {"key": "vaccinations_up_to_date", "label": "Vaccinations up to date", "type": "choice", "options": ["Yes", "No", "Not known"]}, {"key": "development", "label": "Development", "type": "long"}]}, {"title": "Examination", "fields": [{"key": "findings", "label": "Findings", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('ent', 1, 'ENT visit',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}]}, {"title": "Examination", "fields": [{"key": "right_ear", "label": "Right ear", "type": "long"}, {"key": "left_ear", "label": "Left ear", "type": "long"}, {"key": "nose", "label": "Nose", "type": "long"}, {"key": "throat_and_neck", "label": "Throat and neck", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('eye', 1, 'Eye examination',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}]}, {"title": "Right eye", "fields": [{"key": "vision_right", "label": "Vision right", "type": "text"}, {"key": "pressure_right", "label": "Pressure right", "type": "number", "unit": "mmHg"}, {"key": "refraction_right", "label": "Refraction right", "type": "text"}]}, {"title": "Left eye", "fields": [{"key": "vision_left", "label": "Vision left", "type": "text"}, {"key": "pressure_left", "label": "Pressure left", "type": "number", "unit": "mmHg"}, {"key": "refraction_left", "label": "Refraction left", "type": "text"}]}, {"title": "Findings", "fields": [{"key": "front_of_the_eye", "label": "Front of the eye", "type": "long"}, {"key": "back_of_the_eye", "label": "Back of the eye", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('gynaecology', 1, 'Gynaecology visit',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "last_period", "label": "Last period", "type": "date"}, {"key": "pregnancies_and_births", "label": "Pregnancies and births", "type": "text"}]}, {"title": "Examination", "fields": [{"key": "findings", "label": "Findings", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('gynaecology', 2, 'Antenatal visit',
     '{"sections": [{"title": "Pregnancy", "fields": [{"key": "weeks", "label": "Weeks", "type": "number", "unit": "weeks", "required": true}, {"key": "expected_date", "label": "Expected date", "type": "date"}, {"key": "complaints", "label": "Complaints", "type": "long"}]}, {"title": "Examination", "fields": [{"key": "height_of_the_womb", "label": "Height of the womb", "type": "number", "unit": "cm"}, {"key": "heartbeat_of_the_baby", "label": "Heartbeat of the baby", "type": "number", "unit": "per minute"}, {"key": "swelling", "label": "Swelling", "type": "yes_no"}, {"key": "findings", "label": "Findings", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}'),
    ('physiotherapy', 1, 'First assessment',
     '{"sections": [{"title": "Complaint", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "what_makes_it_better_or_worse", "label": "What makes it better or worse", "type": "long"}]}, {"title": "Assessment", "fields": [{"key": "movement", "label": "Movement", "type": "long"}, {"key": "strength", "label": "Strength", "type": "long"}, {"key": "pain_at_rest", "label": "Pain at rest", "type": "number", "unit": "0 to 10"}, {"key": "pain_in_movement", "label": "Pain in movement", "type": "number", "unit": "0 to 10"}]}, {"title": "Plan", "fields": [{"key": "goal", "label": "Goal", "type": "long"}, {"key": "plan", "label": "Plan", "type": "long"}, {"key": "exercises_at_home", "label": "Exercises at home", "type": "long"}]}]}'),
    ('physiotherapy', 2, 'Session',
     '{"sections": [{"title": "Session", "fields": [{"key": "since_the_last_session", "label": "Since the last session", "type": "long"}, {"key": "what_was_done", "label": "What was done", "type": "long", "required": true}, {"key": "response", "label": "Response", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "exercises_at_home", "label": "Exercises at home", "type": "long"}]}]}'),
    ('custom', 1, 'Visit note',
     '{"sections": [{"title": "Notes", "fields": [{"key": "main_complaint", "label": "Main complaint", "type": "long", "required": true}, {"key": "findings", "label": "Findings", "type": "long"}]}, {"title": "Plan", "fields": [{"key": "plan", "label": "Plan", "type": "long"}, {"key": "advice_given", "label": "Advice given", "type": "long"}]}]}')
ON CONFLICT (category_code, name) DO UPDATE SET position = EXCLUDED.position, definition = EXCLUDED.definition;

-- Clinics added before this file existed.
DO $$
DECLARE t uuid; c text;
BEGIN
    FOR t IN SELECT id FROM core.tenants x WHERE NOT EXISTS (SELECT 1 FROM core.number_sequences n WHERE n.tenant_id = x.id) LOOP
        PERFORM clinic.prepare_tenant(t);
        FOR c IN SELECT category_code FROM core.tenant_categories WHERE tenant_id = t LOOP PERFORM clinic.apply_pack(t, c); END LOOP;
    END LOOP;
    -- Clinics from before there were templates.
    FOR t, c IN SELECT x.tenant_id, x.category_code FROM core.tenant_categories x WHERE NOT EXISTS (SELECT 1 FROM emr.form_templates f WHERE f.tenant_id = x.tenant_id) LOOP
        PERFORM clinic.apply_templates(t, c);
    END LOOP;
END $$;

COMMIT;
