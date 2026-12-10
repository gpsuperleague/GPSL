-- Owners Shop: Squad releases aisle (+1 ₿25k / +2 ₿40k / +3 ₿60k).
-- Short hotfix — run this alone if the big foreign_release patch failed on theme_key.
-- Safe re-run.

NOTIFY pgrst, 'reload schema';

ALTER TABLE public.owners_shop_items
  DROP CONSTRAINT IF EXISTS owners_shop_items_prize_type_check;
ALTER TABLE public.owners_shop_items
  ADD CONSTRAINT owners_shop_items_prize_type_check
  CHECK (prize_type = ANY (ARRAY[
    'medical_token', 'fee_discount', 'appeal_card', 'draft_token',
    'agent_bribe', 'winner_medal', 'foreign_release_pack'
  ]));

ALTER TABLE public.owners_shop_items
  DROP CONSTRAINT IF EXISTS owners_shop_items_param_check;
ALTER TABLE public.owners_shop_items
  ADD CONSTRAINT owners_shop_items_param_check
  CHECK (
    (prize_type = 'medical_token' AND param_int IN (2, 4, 6, 8, 10))
    OR (prize_type = 'fee_discount' AND param_int > 0 AND param_int <= 50)
    OR (prize_type = 'appeal_card' AND param_int IS NULL)
    OR (prize_type = 'draft_token' AND (param_int IS NULL OR param_int > 0))
    OR (prize_type = 'agent_bribe' AND param_int IS NULL)
    OR (prize_type = 'winner_medal' AND param_int IS NULL)
    OR (prize_type = 'foreign_release_pack' AND param_int IN (1, 2, 3))
  );

ALTER TABLE public.owners_shop_sections
  DROP CONSTRAINT IF EXISTS owners_shop_sections_theme_key_check;
ALTER TABLE public.owners_shop_sections
  ADD CONSTRAINT owners_shop_sections_theme_key_check
  CHECK (theme_key = ANY (ARRAY[
    'medical', 'discipline', 'default', 'coming', 'shady', 'releases'
  ]));

INSERT INTO public.owners_shop_sections (code, label, kicker, intro, theme_key, sort_order, is_active)
VALUES (
  'squad_releases',
  'Squad releases',
  'Foreign slots',
  'Buy extra foreign-sale slots for the season (max +3 slots purchased this season). Applies immediately — not club inventory.',
  'releases',
  45,
  true
)
ON CONFLICT (code) DO UPDATE SET
  label = EXCLUDED.label,
  kicker = EXCLUDED.kicker,
  intro = EXCLUDED.intro,
  theme_key = EXCLUDED.theme_key,
  sort_order = EXCLUDED.sort_order,
  is_active = true,
  updated_at = now();

INSERT INTO public.owners_shop_items (
  section_id, sku_code, title, description, price, prize_type, param_int,
  quantity_granted, badge_label, sort_order, is_active
)
SELECT
  s.id,
  v.sku,
  v.title,
  v.description,
  v.price,
  'foreign_release_pack',
  v.n,
  1,
  v.badge,
  v.sort_order,
  true
FROM public.owners_shop_sections s
CROSS JOIN (
  VALUES
    ('foreign_release_1', 'Foreign release +1', 'Adds 1 foreign-sale slot this season. Season purchase cap: +3 slots.', 25000, 1, '+1', 10),
    ('foreign_release_2', 'Foreign release +2', 'Adds 2 foreign-sale slots this season. Season purchase cap: +3 slots.', 40000, 2, '+2', 20),
    ('foreign_release_3', 'Foreign release +3', 'Adds 3 foreign-sale slots this season (fills the +3 purchase cap).', 60000, 3, '+3', 30)
) AS v(sku, title, description, price, n, badge, sort_order)
WHERE s.code = 'squad_releases'
ON CONFLICT (sku_code) DO UPDATE
  SET title = EXCLUDED.title,
      description = EXCLUDED.description,
      price = EXCLUDED.price,
      prize_type = EXCLUDED.prize_type,
      param_int = EXCLUDED.param_int,
      badge_label = EXCLUDED.badge_label,
      is_active = true,
      section_id = EXCLUDED.section_id,
      updated_at = now();

SELECT jsonb_build_object(
  'section', (SELECT id FROM public.owners_shop_sections WHERE code = 'squad_releases'),
  'theme_ok', EXISTS (
    SELECT 1 FROM public.owners_shop_sections
    WHERE code = 'squad_releases' AND theme_key = 'releases'
  ),
  'packs', (
    SELECT jsonb_agg(jsonb_build_object('sku', sku_code, 'price', price, 'n', param_int) ORDER BY sort_order)
    FROM public.owners_shop_items
    WHERE prize_type = 'foreign_release_pack'
  )
) AS report;
