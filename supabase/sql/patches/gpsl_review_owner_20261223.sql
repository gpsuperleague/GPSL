-- Google Play review owner.
-- Creates club REV outside every league division, seeds a review-only squad,
-- and blocks that club from live transfers, fixtures, chat posts, and DMs.
-- Apply in the Supabase SQL editor. Safe re-run.
-- After this, create the review login, then link it on admin_review_owner.html.

ALTER TABLE public."Clubs"
  ADD COLUMN IF NOT EXISTS is_review_club boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  v_continent text := 'western_europe';
BEGIN
  IF to_regprocedure('public.competition_nation_to_continent(text)') IS NOT NULL THEN
    v_continent := coalesce(
      nullif(btrim(public.competition_nation_to_continent('England')), ''),
      'western_europe'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public."Clubs" c WHERE c."ShortName" = 'REV') THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'Clubs' AND column_name = 'continent'
    ) THEN
      INSERT INTO public."Clubs" (
        "ShortName", "Club", "Stadium", "Capacity", "Nation", continent, is_archived, is_review_club
      ) VALUES (
        'REV', 'GPSL Review', 'Review Ground', 10000, 'England', v_continent, false, true
      );
    ELSE
      INSERT INTO public."Clubs" (
        "ShortName", "Club", "Stadium", "Capacity", "Nation", is_archived, is_review_club
      ) VALUES (
        'REV', 'GPSL Review', 'Review Ground', 10000, 'England', false, true
      );
    END IF;
  END IF;
END;
$$;

UPDATE public."Clubs"
SET "Club" = 'GPSL Review',
    is_archived = false,
    is_review_club = true
WHERE "ShortName" = 'REV';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Clubs' AND column_name = 'continent'
  ) THEN
    UPDATE public."Clubs"
    SET continent = 'western_europe'
    WHERE "ShortName" = 'REV'
      AND (continent IS NULL OR continent NOT IN (
        'south_america', 'north_america',
        'northern_europe', 'western_europe', 'southern_europe', 'eastern_europe',
        'asia', 'africa'
      ));
  END IF;
END;
$$;

DELETE FROM public.competition_club_seasons
WHERE club_short_name = 'REV';

DO $$
BEGIN
  IF to_regclass('public."Club_Finances"') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public."Club_Finances" f WHERE f.club_name = 'REV') THEN
    INSERT INTO public."Club_Finances" (club_name, balance)
    VALUES ('REV', 50000000);
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_club_is_review(p_short text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Clubs" c
    WHERE c."ShortName" = upper(btrim(coalesce(p_short, '')))
      AND c.is_review_club = true
  );
$$;

CREATE OR REPLACE FUNCTION public.gpsl_user_is_review_owner(p_uid uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Clubs" c
    WHERE c.owner_id = p_uid
      AND c.is_review_club = true
  );
$$;

-- Review-only squad. These Konami IDs are reserved and stay contracted to REV.
INSERT INTO public."Players" (
  "Konami_ID", "Name", "Position", "Nation", "Age", "Rating",
  "Potential", "Calc_Potential", "Playstyle", "Height", "Stronger_Foot",
  "Weak_Foot_Usage", "Weak_Foot_Accuracy", market_value, "Maximum_Reserve_Price",
  "Contracted_Team", pesdb_unavailable
)
SELECT
  v.kid, v.name, v.pos, v.nation, v.age, v.rating,
  v.rating, v.rating, v.style, 180, 'Right',
  'Rarely', 'Medium', v.mv, v.mv,
  'REV', false
FROM (
  VALUES
    (900000001, 'Review Keeper', 'GK', 'England', 26, 74, 'Defensive Goalkeeper', 1200000),
    (900000002, 'Review Back A', 'CB', 'England', 27, 73, 'Build Up', 1100000),
    (900000003, 'Review Back B', 'CB', 'Scotland', 25, 72, 'The Destroyer', 1000000),
    (900000004, 'Review Left', 'LB', 'Wales', 24, 71, 'Offensive Full-back', 900000),
    (900000005, 'Review Right', 'RB', 'Ireland', 28, 71, 'Defensive Full-back', 900000),
    (900000006, 'Review Hold', 'DMF', 'England', 29, 74, 'Anchor Man', 1300000),
    (900000007, 'Review Mid A', 'CMF', 'England', 23, 75, 'Box-to-Box', 1500000),
    (900000008, 'Review Mid B', 'CMF', 'France', 26, 73, 'Orchestrator', 1200000),
    (900000009, 'Review Wide A', 'LMF', 'Spain', 22, 72, 'Roaming Flank', 1000000),
    (900000010, 'Review Wide B', 'RMF', 'Portugal', 24, 72, 'Cross Specialist', 1000000),
    (900000011, 'Review Hole', 'AMF', 'England', 25, 76, 'Creative Playmaker', 1800000),
    (900000012, 'Review Striker', 'CF', 'England', 27, 77, 'Goal Poacher', 2200000),
    (900000013, 'Review Sub Keeper', 'GK', 'England', 31, 68, 'Offensive Goalkeeper', 400000),
    (900000014, 'Review Sub Back', 'CB', 'England', 21, 67, 'Extra Frontman', 350000),
    (900000015, 'Review Sub Mid', 'CMF', 'England', 20, 68, 'Box-to-Box', 400000),
    (900000016, 'Review Sub Wide', 'LWF', 'England', 22, 70, 'Prolific Winger', 700000),
    (900000017, 'Review Sub Forward', 'CF', 'England', 19, 66, 'Fox in the Box', 300000),
    (900000018, 'Review Utility', 'CMF', 'England', 30, 69, 'Orchestrator', 500000)
) AS v(kid, name, pos, nation, age, rating, style, mv)
WHERE NOT EXISTS (
  SELECT 1 FROM public."Players" p WHERE p."Konami_ID"::text = v.kid::text
);

UPDATE public."Players"
SET "Contracted_Team" = 'REV'
WHERE "Konami_ID"::text BETWEEN '900000001' AND '900000018';

CREATE OR REPLACE FUNCTION public.admin_review_owner_link(
  p_owner_email text,
  p_owner_tag text DEFAULT 'GPSL Review'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
  v_tag text := coalesce(nullif(btrim(p_owner_tag), ''), 'GPSL Review');
  v_uid uuid;
  v_existing text;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF v_email = '' THEN
    RAISE EXCEPTION 'Review owner email is required';
  END IF;

  SELECT u.id INTO v_uid
  FROM auth.users u
  WHERE lower(u.email) = v_email
  LIMIT 1;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No login exists for %. Create the login first.', p_owner_email;
  END IF;

  SELECT c."ShortName" INTO v_existing
  FROM public."Clubs" c
  WHERE c.owner_id = v_uid
    AND c."ShortName" <> 'REV'
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    RAISE EXCEPTION 'That login already owns %. Use a separate review login.', v_existing;
  END IF;

  PERFORM set_config('gpsl.review_link', '1', true);

  UPDATE public."Clubs"
  SET owner_id = NULL,
      owner = NULL
  WHERE "ShortName" = 'REV'
    AND owner_id IS DISTINCT FROM v_uid;

  UPDATE public."Clubs"
  SET owner_id = v_uid,
      owner = v_tag,
      is_review_club = true,
      is_archived = false
  WHERE "ShortName" = 'REV';

  INSERT INTO public.gpsl_owner_registry (
    owner_id, status, owner_tag, last_club_short_name, status_note, status_changed_at
  ) VALUES (
    v_uid, 'active', v_tag, 'REV', 'Google Play review owner', now()
  )
  ON CONFLICT (owner_id) DO UPDATE
  SET status = 'active',
      owner_tag = excluded.owner_tag,
      last_club_short_name = 'REV',
      status_note = 'Google Play review owner',
      status_changed_at = now();

  BEGIN
    PERFORM public.waiting_list_leave_list(v_uid);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  DELETE FROM public.competition_club_seasons
  WHERE club_short_name = 'REV';

  RETURN jsonb_build_object(
    'ok', true,
    'email', v_email,
    'owner_id', v_uid,
    'club_short_name', 'REV',
    'owner_tag', v_tag
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_transfer_bid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player_club text;
BEGIN
  IF public.gpsl_club_is_review(NEW.bidder_club_id::text)
     OR public.gpsl_user_is_review_owner(auth.uid()) THEN
    RAISE EXCEPTION 'The GPSL review club cannot bid in the live transfer market';
  END IF;

  IF NEW.player_id IS NOT NULL THEN
    SELECT p."Contracted_Team" INTO v_player_club
    FROM public."Players" p
    WHERE p."Konami_ID"::text = NEW.player_id::text
    LIMIT 1;
    IF public.gpsl_club_is_review(v_player_club) THEN
      RAISE EXCEPTION 'Review club players cannot be bought by league clubs';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_transfer_listing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.gpsl_club_is_review(NEW.seller_club_id::text)
     OR public.gpsl_user_is_review_owner(auth.uid()) THEN
    RAISE EXCEPTION 'The GPSL review club cannot list players on the live transfer market';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_fixture()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.gpsl_club_is_review(NEW.home_club_short_name)
     OR public.gpsl_club_is_review(NEW.away_club_short_name) THEN
    RAISE EXCEPTION 'The GPSL review club cannot be placed in a league fixture';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_owner_block_chat()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.gpsl_user_is_review_owner(NEW.user_id) THEN
    RAISE EXCEPTION 'The GPSL review login can read chat, but it cannot post in league rooms';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW."ShortName" = 'REV'
     AND NEW.owner_id IS DISTINCT FROM OLD.owner_id
     AND current_setting('gpsl.review_link', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'GPSL Review can only be linked from Admin, Google review owner';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_season_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.gpsl_club_is_review(NEW.club_short_name) THEN
    RAISE EXCEPTION 'The GPSL review club cannot join a league division';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_player_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kid text := coalesce(NEW."Konami_ID"::text, OLD."Konami_ID"::text, '');
  v_reserved boolean := v_kid BETWEEN '900000001' AND '900000018';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF public.gpsl_club_is_review(NEW."Contracted_Team") AND NOT v_reserved THEN
      RAISE EXCEPTION 'Only the reserved review squad can be contracted to GPSL Review';
    END IF;
    RETURN NEW;
  END IF;

  IF public.gpsl_club_is_review(OLD."Contracted_Team")
     AND NEW."Contracted_Team" IS DISTINCT FROM 'REV' THEN
    RAISE EXCEPTION 'Review club players stay on GPSL Review';
  END IF;

  IF public.gpsl_club_is_review(NEW."Contracted_Team") AND NOT v_reserved THEN
    RAISE EXCEPTION 'League players cannot be signed by GPSL Review';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_special_bid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.gpsl_club_is_review(NEW.club_id)
     OR public.gpsl_user_is_review_owner(NEW.owner_id) THEN
    RAISE EXCEPTION 'The GPSL review club cannot bid in live special auctions';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_review_club_block_natter()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.gpsl_club_is_review(NEW.club_short_name)
     OR public.gpsl_user_is_review_owner(NEW.owner_id) THEN
    RAISE EXCEPTION 'The GPSL review login cannot post on Natter';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public."Player_Transfer_Bids"') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_club_block_transfer_bid ON public."Player_Transfer_Bids";
    CREATE TRIGGER review_club_block_transfer_bid
      BEFORE INSERT OR UPDATE ON public."Player_Transfer_Bids"
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_club_block_transfer_bid();
  END IF;

  IF to_regclass('public."Player_Transfer_Listings"') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_club_block_transfer_listing ON public."Player_Transfer_Listings";
    CREATE TRIGGER review_club_block_transfer_listing
      BEFORE INSERT OR UPDATE ON public."Player_Transfer_Listings"
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_club_block_transfer_listing();
  END IF;

  IF to_regclass('public.competition_fixtures') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_club_block_fixture ON public.competition_fixtures;
    CREATE TRIGGER review_club_block_fixture
      BEFORE INSERT OR UPDATE ON public.competition_fixtures
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_club_block_fixture();
  END IF;

  IF to_regclass('public.gpsl_chat_messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_owner_block_chat ON public.gpsl_chat_messages;
    CREATE TRIGGER review_owner_block_chat
      BEFORE INSERT ON public.gpsl_chat_messages
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_owner_block_chat();
  END IF;

  IF to_regclass('public.gpsl_dm_messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_owner_block_dm ON public.gpsl_dm_messages;
    CREATE TRIGGER review_owner_block_dm
      BEFORE INSERT ON public.gpsl_dm_messages
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_owner_block_chat();
  END IF;

  DROP TRIGGER IF EXISTS review_club_block_owner_change ON public."Clubs";
  CREATE TRIGGER review_club_block_owner_change
    BEFORE UPDATE OF owner_id ON public."Clubs"
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_review_club_block_owner_change();

  IF to_regclass('public.competition_club_seasons') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_club_block_season_row ON public.competition_club_seasons;
    CREATE TRIGGER review_club_block_season_row
      BEFORE INSERT OR UPDATE ON public.competition_club_seasons
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_club_block_season_row();
  END IF;

  DROP TRIGGER IF EXISTS review_club_block_player_move ON public."Players";
  CREATE TRIGGER review_club_block_player_move
    BEFORE INSERT OR UPDATE OF "Contracted_Team" ON public."Players"
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_review_club_block_player_move();

  IF to_regclass('public.special_auction_bids') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_club_block_special_bid ON public.special_auction_bids;
    CREATE TRIGGER review_club_block_special_bid
      BEFORE INSERT OR UPDATE ON public.special_auction_bids
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_club_block_special_bid();
  END IF;

  IF to_regclass('public.natter_posts') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS review_club_block_natter ON public.natter_posts;
    CREATE TRIGGER review_club_block_natter
      BEFORE INSERT OR UPDATE ON public.natter_posts
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_review_club_block_natter();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_owner_link(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_owner_link(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_club_is_review(text) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_user_is_review_owner(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
