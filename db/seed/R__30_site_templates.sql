-- =============================================================================
-- The templates for the clinics' websites. One that was changed in the console keeps the changes.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

WITH words (content) AS (VALUES ('{
    "headline": "A better smile begins here.",
    "intro": "Dental care with precision, comfort and modern technology.",
    "techTitle": "Precision technology",
    "techText": "We look closely before we treat, and show you what we see. You decide with the whole picture in front of you.",
    "smileTitle": "Smile transformation",
    "smileText": "Move the handle to see what a brighter smile can look like.",
    "closing": "Your smile. Our precision."}'::jsonb))
INSERT INTO core.site_templates (code, name, description, design, look, category_code, content, position)
SELECT v.code, v.name, v.description, v.design, v.look, v.category, CASE WHEN v.design = 'smile' THEN w.content ELSE '{}' END, v.position
  FROM words w, (VALUES
    ('dental_signature', 'Signature Dental', '3D tooth under glass, scan and smile. Porcelain white with ink blue and a touch of gold.', 'smile', 'pearl', 'dental', 10),
    ('dental_midnight',  'Midnight Dental',  'The same 3D scenes, dark from top to bottom, with gold.', 'smile', 'midnight', 'dental', 20),
    ('dental_fresh',     'Fresh Dental',     'The same 3D scenes in fresh white with emerald.', 'smile', 'mint', 'dental', 30),
    ('dental_rose',      'Rosé Dental',      'The same 3D scenes in blush and plum. Made for cosmetic dentistry.', 'smile', 'rose', 'dental', 40),
    ('simple',           'Simple',           'Services, team, hours and directions on one clear page. For every kind of clinic.', 'simple', 'pearl', NULL, 100)
  ) v (code, name, description, design, look, category, position)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, design = EXCLUDED.design, look = EXCLUDED.look, category_code = EXCLUDED.category_code, content = EXCLUDED.content, position = EXCLUDED.position
 WHERE site_templates.edited_at IS NULL;

COMMIT;
