-- =============================================================================
--  Routes — PostgreSQL + PostGIS schema (Phase 1)
-- =============================================================================
--
--  Design notes
--  ------------
--  * All geometries are stored as `geometry(..., 4326)` (WGS-84 lon/lat), which
--    is what GPS, Mapbox and GeoJSON speak natively. Distances are computed by
--    casting to `geography` so results are in metres on the spheroid.
--  * `routes` holds every shareable path regardless of origin (AI-generated,
--    recorded, imported). `drive_recordings` holds the raw Strava-style
--    telemetry; publishing a recording creates a `routes` row that points back.
--  * Live recording appends to `recording_points` (cheap inserts, indexed by
--    time). On stop, `finalize_drive_recording()` folds the points into a single
--    LineStringZM (Z = altitude, M = epoch seconds) and computes stats.
--  * Derived columns (length, start/end points, bbox) are maintained by trigger
--    rather than generated columns so the SQL stays portable across managed
--    Postgres providers with older PostGIS versions.
--
--  Apply with:  psql "$DATABASE_URL" -f db/schema.sql
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fuzzy title search
CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive handles

-- -----------------------------------------------------------------------------
--  Enums
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE route_source AS ENUM ('ai_generated', 'recorded', 'imported');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE route_visibility AS ENUM ('private', 'unlisted', 'public');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE recording_status AS ENUM ('recording', 'paused', 'completed', 'discarded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE waypoint_kind AS ENUM ('start', 'via', 'end', 'poi');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
--  Shared trigger: updated_at
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
--  users
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handle          citext NOT NULL UNIQUE,
  display_name    text   NOT NULL,
  avatar_url      text,
  -- Coarse home base; lets "near me" work before geolocation permission is granted.
  home_location   geometry(Point, 4326),
  units           text   NOT NULL DEFAULT 'km' CHECK (units IN ('km', 'mi')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS users_home_location_gix ON users USING GIST (home_location);
DROP TRIGGER IF EXISTS users_set_updated_at ON users;
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
--  drive_recordings  (Strava-style raw drives)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drive_recordings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status              recording_status NOT NULL DEFAULT 'recording',
  title               text,
  notes               text,
  started_at          timestamptz NOT NULL DEFAULT now(),
  ended_at            timestamptz,

  -- Materialised on finalize. X=lon, Y=lat, Z=altitude m, M=epoch seconds.
  path                geometry(LineStringZM, 4326),
  distance_m          double precision,
  elapsed_s           integer,   -- wall clock incl. pauses
  moving_s            integer,   -- time with speed > 1 m/s
  avg_speed_mps       real,      -- distance / moving time
  max_speed_mps       real,
  elevation_gain_m    real,

  -- AI analysis of the recorded path (Phase 3): suggested tags + rationale.
  ai_suggested_tags   text[] NOT NULL DEFAULT '{}',
  ai_analysis         jsonb,

  -- Set when the user publishes the recording as a community route.
  published_route_id  uuid,

  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX IF NOT EXISTS drive_recordings_user_started_idx ON drive_recordings (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS drive_recordings_path_gix ON drive_recordings USING GIST (path);
DROP TRIGGER IF EXISTS drive_recordings_set_updated_at ON drive_recordings;
CREATE TRIGGER drive_recordings_set_updated_at BEFORE UPDATE ON drive_recordings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Live GPS samples. Append-only during a drive; folded into `path` on finalize.
CREATE TABLE IF NOT EXISTS recording_points (
  id            bigserial PRIMARY KEY,
  recording_id  uuid NOT NULL REFERENCES drive_recordings(id) ON DELETE CASCADE,
  recorded_at   timestamptz NOT NULL,
  point         geometry(PointZ, 4326) NOT NULL,   -- Z = altitude in metres (0 if unknown)
  speed_mps     real,
  heading_deg   real CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360)),
  accuracy_m    real,
  -- true for samples captured while paused; excluded from distance/stats.
  is_paused     boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS recording_points_rec_time_idx ON recording_points (recording_id, recorded_at);
CREATE INDEX IF NOT EXISTS recording_points_point_gix ON recording_points USING GIST (point);

-- -----------------------------------------------------------------------------
--  routes  (shareable paths: AI-generated, recorded, imported)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS routes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id             uuid REFERENCES users(id) ON DELETE SET NULL,
  source                route_source     NOT NULL,
  visibility            route_visibility NOT NULL DEFAULT 'private',

  title                 text NOT NULL,
  description           text,

  -- The drivable path. 2-D is enough for navigation; elevation lives on recordings.
  path                  geometry(LineString, 4326) NOT NULL,

  -- Derived by trigger from `path`; indexed for "routes starting near me".
  start_point           geometry(Point, 4326),
  end_point             geometry(Point, 4326),
  bbox                  geometry(Polygon, 4326),
  distance_m            double precision,
  is_loop               boolean,           -- start within 500 m of end

  estimated_duration_s  integer,           -- from Mapbox Directions or the recording

  -- Curation metadata.
  tags                  text[] NOT NULL DEFAULT '{}',          -- e.g. {country_roads,twisty}
  curviness_score       real CHECK (curviness_score IS NULL OR (curviness_score BETWEEN 0 AND 1)),
  scenery_score         real CHECK (scenery_score   IS NULL OR (scenery_score   BETWEEN 0 AND 1)),

  -- Provenance for AI routes: the exact DriveQuery (lib/ai/schemas.ts) that
  -- produced this route, the model, and the raw prompt. Lets us replay/evaluate.
  ai_query              jsonb,
  ai_model              text,
  ai_prompt             text,

  -- Provenance for recorded routes.
  source_recording_id   uuid REFERENCES drive_recordings(id) ON DELETE SET NULL,

  -- Denormalised social counters, maintained by triggers below.
  upvote_count          integer NOT NULL DEFAULT 0,
  review_count          integer NOT NULL DEFAULT 0,
  drive_count           integer NOT NULL DEFAULT 0,
  avg_rating            real,

  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),

  CHECK (source <> 'ai_generated' OR ai_query IS NOT NULL),
  CHECK (source <> 'recorded'     OR source_recording_id IS NOT NULL)
);

ALTER TABLE drive_recordings
  DROP CONSTRAINT IF EXISTS drive_recordings_published_route_fk,
  ADD  CONSTRAINT drive_recordings_published_route_fk
       FOREIGN KEY (published_route_id) REFERENCES routes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS routes_path_gix         ON routes USING GIST (path);
CREATE INDEX IF NOT EXISTS routes_start_point_gix  ON routes USING GIST (start_point);
CREATE INDEX IF NOT EXISTS routes_bbox_gix         ON routes USING GIST (bbox);
CREATE INDEX IF NOT EXISTS routes_tags_gin         ON routes USING GIN  (tags);
CREATE INDEX IF NOT EXISTS routes_ai_query_gin     ON routes USING GIN  (ai_query jsonb_path_ops);
CREATE INDEX IF NOT EXISTS routes_title_trgm       ON routes USING GIN  (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS routes_feed_idx         ON routes (visibility, created_at DESC);
CREATE INDEX IF NOT EXISTS routes_popular_idx      ON routes (visibility, upvote_count DESC);
CREATE INDEX IF NOT EXISTS routes_author_idx       ON routes (author_id, created_at DESC);

-- Keep start/end/bbox/length/is_loop in sync with `path`.
CREATE OR REPLACE FUNCTION routes_derive_from_path() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NOT ST_Equals(NEW.path, OLD.path) THEN
    NEW.start_point := ST_StartPoint(NEW.path);
    NEW.end_point   := ST_EndPoint(NEW.path);
    NEW.bbox        := ST_Envelope(NEW.path);
    NEW.distance_m  := ST_Length(NEW.path::geography);
    NEW.is_loop     := ST_DWithin(NEW.start_point::geography, NEW.end_point::geography, 500);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS routes_derive_from_path ON routes;
CREATE TRIGGER routes_derive_from_path BEFORE INSERT OR UPDATE OF path ON routes
  FOR EACH ROW EXECUTE FUNCTION routes_derive_from_path();

DROP TRIGGER IF EXISTS routes_set_updated_at ON routes;
CREATE TRIGGER routes_set_updated_at BEFORE UPDATE ON routes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Ordered waypoints: the "via" points sent to Mapbox Directions, plus POIs
-- (viewpoints, cafes) surfaced in navigation.
CREATE TABLE IF NOT EXISTS route_waypoints (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id   uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  seq        smallint NOT NULL,
  kind       waypoint_kind NOT NULL DEFAULT 'via',
  name       text,
  point      geometry(Point, 4326) NOT NULL,
  UNIQUE (route_id, seq)
);
CREATE INDEX IF NOT EXISTS route_waypoints_point_gix ON route_waypoints USING GIST (point);

-- -----------------------------------------------------------------------------
--  Social: votes, reviews, "drive this route" events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS route_votes (
  route_id    uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  value       smallint NOT NULL CHECK (value IN (-1, 1)),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (route_id, user_id)
);

CREATE TABLE IF NOT EXISTS route_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id    uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (route_id, user_id)
);
CREATE INDEX IF NOT EXISTS route_reviews_route_idx ON route_reviews (route_id, created_at DESC);
DROP TRIGGER IF EXISTS route_reviews_set_updated_at ON route_reviews;
CREATE TRIGGER route_reviews_set_updated_at BEFORE UPDATE ON route_reviews FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One row each time someone taps "Drive this route". Links to the recording
-- they made, if any, so we can later compare planned vs. actual.
CREATE TABLE IF NOT EXISTS route_drives (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id      uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  recording_id  uuid REFERENCES drive_recordings(id) ON DELETE SET NULL,
  started_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS route_drives_route_idx ON route_drives (route_id, started_at DESC);

-- Counter maintenance -----------------------------------------------------------
CREATE OR REPLACE FUNCTION routes_refresh_vote_count() RETURNS trigger AS $$
DECLARE target uuid := COALESCE(NEW.route_id, OLD.route_id);
BEGIN
  UPDATE routes
     SET upvote_count = (SELECT COALESCE(SUM(value), 0) FROM route_votes WHERE route_id = target)
   WHERE id = target;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS route_votes_refresh ON route_votes;
CREATE TRIGGER route_votes_refresh AFTER INSERT OR UPDATE OR DELETE ON route_votes
  FOR EACH ROW EXECUTE FUNCTION routes_refresh_vote_count();

CREATE OR REPLACE FUNCTION routes_refresh_review_stats() RETURNS trigger AS $$
DECLARE target uuid := COALESCE(NEW.route_id, OLD.route_id);
BEGIN
  UPDATE routes r
     SET review_count = s.cnt,
         avg_rating   = s.avg
    FROM (SELECT COUNT(*) AS cnt, AVG(rating)::real AS avg FROM route_reviews WHERE route_id = target) s
   WHERE r.id = target;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS route_reviews_refresh ON route_reviews;
CREATE TRIGGER route_reviews_refresh AFTER INSERT OR UPDATE OR DELETE ON route_reviews
  FOR EACH ROW EXECUTE FUNCTION routes_refresh_review_stats();

CREATE OR REPLACE FUNCTION routes_bump_drive_count() RETURNS trigger AS $$
BEGIN
  UPDATE routes SET drive_count = drive_count + 1 WHERE id = NEW.route_id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS route_drives_bump ON route_drives;
CREATE TRIGGER route_drives_bump AFTER INSERT ON route_drives
  FOR EACH ROW EXECUTE FUNCTION routes_bump_drive_count();

-- -----------------------------------------------------------------------------
--  Functions used by the AI curation pipeline and the recorder
-- -----------------------------------------------------------------------------

-- Fold live samples into a single LineStringZM and compute stats.
-- Called once when the driver taps Stop.
CREATE OR REPLACE FUNCTION finalize_drive_recording(p_recording_id uuid) RETURNS drive_recordings AS $$
DECLARE
  rec drive_recordings;
BEGIN
  WITH pts AS (
    SELECT point, recorded_at, speed_mps
      FROM recording_points
     WHERE recording_id = p_recording_id AND NOT is_paused
     ORDER BY recorded_at
  ),
  line AS (
    SELECT ST_MakeLine(
             ST_SetSRID(ST_MakePoint(ST_X(point), ST_Y(point), COALESCE(ST_Z(point), 0),
                                     EXTRACT(EPOCH FROM recorded_at)), 4326)
             ORDER BY recorded_at
           ) AS geom
      FROM pts
  ),
  stats AS (
    SELECT COUNT(*) FILTER (WHERE speed_mps > 1)              AS moving_samples,
           MAX(speed_mps)                                       AS max_speed,
           MIN(recorded_at)                                     AS first_at,
           MAX(recorded_at)                                     AS last_at
      FROM pts
  )
  UPDATE drive_recordings d
     SET path          = line.geom,
         distance_m    = ST_Length(line.geom::geography),
         elapsed_s     = EXTRACT(EPOCH FROM (COALESCE(d.ended_at, now()) - d.started_at))::int,
         -- Samples are ~1 Hz in Phase 3's recorder, so moving samples ≈ moving seconds.
         moving_s      = stats.moving_samples,
         avg_speed_mps = CASE WHEN stats.moving_samples > 0
                              THEN (ST_Length(line.geom::geography) / stats.moving_samples)::real END,
         max_speed_mps = stats.max_speed,
         status        = 'completed',
         ended_at      = COALESCE(d.ended_at, stats.last_at, now())
    FROM line, stats
   WHERE d.id = p_recording_id
  RETURNING d.* INTO rec;
  RETURN rec;
END;
$$ LANGUAGE plpgsql;

-- Community routes starting within `p_radius_m` of a point, optionally
-- filtered by length window and tags. This is the "historical community
-- routes" lookup the AI curator runs before falling back to Mapbox.
CREATE OR REPLACE FUNCTION find_candidate_routes(
  p_origin        geometry,          -- Point, SRID 4326
  p_radius_m      double precision,
  p_min_m         double precision DEFAULT NULL,
  p_max_m         double precision DEFAULT NULL,
  p_required_tags text[]           DEFAULT NULL,  -- all must match
  p_loop_only     boolean          DEFAULT false,
  p_limit         integer          DEFAULT 20
) RETURNS SETOF routes AS $$
  SELECT r.*
    FROM routes r
   WHERE r.visibility = 'public'
     AND ST_DWithin(r.start_point::geography, p_origin::geography, p_radius_m)
     AND (p_min_m IS NULL OR r.distance_m >= p_min_m)
     AND (p_max_m IS NULL OR r.distance_m <= p_max_m)
     AND (p_required_tags IS NULL OR r.tags @> p_required_tags)
     AND (NOT p_loop_only OR r.is_loop)
   ORDER BY r.upvote_count DESC, ST_Distance(r.start_point::geography, p_origin::geography)
   LIMIT p_limit;
$$ LANGUAGE sql STABLE;

-- Convenience view for the social feed: defined below the telemetry tables
-- (Phase 2 E3), because it counts real drives from `drive_sessions`.

-- =============================================================================
--  Drive telemetry (Phase 2, 2026-10-13)
-- =============================================================================
--
--  What happens when someone presses "Start drive": one `drive_sessions` row
--  per drive (which route, which candidates were offered, how it ended) and a
--  `drive_events` log (1 Hz fixes, cue changes, off-route enter/leave, guide
--  requests). Anonymous: `client_id` is a random id kept in the browser;
--  `user_id` is attached after sign-in (E2). This is product telemetry, not
--  the user-facing recorder (`drive_recordings`), and must stay subject to
--  consent and a retention window before public launch.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drive_sessions (
  id                  uuid PRIMARY KEY,                 -- generated by the client so events can follow immediately
  client_id           uuid NOT NULL,                    -- anonymous browser id
  user_id             uuid REFERENCES users(id) ON DELETE SET NULL,
  route_id            uuid REFERENCES routes(id) ON DELETE SET NULL,  -- community route, or the saved AI route (E1)
  candidate_id        text NOT NULL,                    -- the planner's feature id, e.g. "loop-315"
  source              text NOT NULL CHECK (source IN ('generated', 'community')),
  distance_m          double precision NOT NULL,
  duration_s          double precision NOT NULL,
  drive_query         jsonb,                            -- the DriveQuery the route was built from
  offered             jsonb NOT NULL DEFAULT '[]',      -- candidate summaries shown in the picker
  chosen_index        integer NOT NULL DEFAULT 0,
  units               text NOT NULL DEFAULT 'mi' CHECK (units IN ('mi', 'km')),
  simulated           boolean NOT NULL DEFAULT false,   -- ?sim=1 playback, not a real car
  device              jsonb NOT NULL DEFAULT '{}',
  started_at          timestamptz NOT NULL,
  ended_at            timestamptz,
  outcome             text CHECK (outcome IN ('arrived', 'ended', 'abandoned')),
  completed_fraction  real CHECK (completed_fraction IS NULL OR (completed_fraction >= 0 AND completed_fraction <= 1)),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX IF NOT EXISTS drive_sessions_client_started_idx ON drive_sessions (client_id, started_at DESC);
CREATE INDEX IF NOT EXISTS drive_sessions_started_idx        ON drive_sessions (started_at DESC);
CREATE INDEX IF NOT EXISTS drive_sessions_candidate_idx      ON drive_sessions (candidate_id);

CREATE TABLE IF NOT EXISTS drive_events (
  id            bigserial PRIMARY KEY,
  session_id    uuid NOT NULL REFERENCES drive_sessions(id) ON DELETE CASCADE,
  recorded_at   timestamptz NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('fix', 'cue', 'off_route', 'on_route', 'guide_requested', 'guide_received', 'guide_failed', 'save_failed', 'end')),
  -- Fix fields (null for other kinds). `point` is derived from lng/lat by trigger
  -- so bulk inserts stay plain parameter lists.
  lng           double precision,
  lat           double precision,
  point         geometry(Point, 4326),
  accuracy_m    real,
  heading_deg   real CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360)),
  speed_mps     real,
  along_m       real,                                   -- distance along the planned route
  off_route_m   real,                                   -- distance from the planned line
  data          jsonb                                   -- kind-specific details (cue index, guide distance, outcome, …)
);
CREATE INDEX IF NOT EXISTS drive_events_session_time_idx ON drive_events (session_id, recorded_at);
CREATE INDEX IF NOT EXISTS drive_events_point_gix        ON drive_events USING GIST (point);

CREATE OR REPLACE FUNCTION drive_events_derive_point() RETURNS trigger AS $$
BEGIN
  IF NEW.lng IS NOT NULL AND NEW.lat IS NOT NULL THEN
    NEW.point := ST_SetSRID(ST_MakePoint(NEW.lng, NEW.lat), 4326);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS drive_events_derive_point ON drive_events;
CREATE TRIGGER drive_events_derive_point BEFORE INSERT OR UPDATE OF lng, lat ON drive_events
  FOR EACH ROW EXECUTE FUNCTION drive_events_derive_point();

-- =============================================================================
--  Saved AI routes (Phase 2 E1, 2026-10-14)
-- =============================================================================
--  "Start drive" saves the chosen candidate as an unlisted route so the drive
--  page has a real, shareable id. Alongside the existing provenance columns
--  (ai_query / ai_model / ai_prompt) the scorer's verdict and the Directions
--  steps are kept, so the drive screen can rebuild the candidate (cues included)
--  from the database alone.
ALTER TABLE routes ADD COLUMN IF NOT EXISTS ai_score jsonb;   -- RouteScore: total, components, metrics
ALTER TABLE routes ADD COLUMN IF NOT EXISTS steps    jsonb;   -- RouteStep[] (Directions steps); '[]' when unknown

-- =============================================================================
--  Accounts and row-level security (Phase 2 E2, 2026-10-14)
-- =============================================================================
--  Sign-in is Supabase Auth (Google, Apple, email magic link). `users.id` IS the
--  Supabase auth user id: the API upserts the profile row on the first
--  authenticated request (apps/web/src/lib/db/users.ts), so this schema needs no
--  reference to the `auth` schema and still applies to plain PostGIS in CI.
--
--  The web API talks to Postgres as the owner role through DATABASE_URL, which
--  bypasses RLS; the policies below are for Supabase's PostgREST, which exposes
--  every table in `public` to anyone holding the publishable key. Without them a
--  browser could read every drive's GPS fixes. Reads are allowed for public
--  routes and for a user's own rows; there are no write policies, so all writes
--  go through the API.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

-- The signed-in user's id from the request JWT (what Supabase's auth.uid() does),
-- in `public` so it exists without the `auth` schema. NULL for anonymous requests.
CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid AS $$
  SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$ LANGUAGE sql STABLE;

ALTER TABLE users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE routes           ENABLE ROW LEVEL SECURITY;
ALTER TABLE route_waypoints  ENABLE ROW LEVEL SECURITY;
ALTER TABLE route_votes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE route_reviews    ENABLE ROW LEVEL SECURITY;
ALTER TABLE route_drives     ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE recording_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_sessions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_events     ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_read_own ON users;
CREATE POLICY users_read_own ON users FOR SELECT USING (id = current_user_id());

DROP POLICY IF EXISTS routes_read_public_or_own ON routes;
CREATE POLICY routes_read_public_or_own ON routes FOR SELECT
  USING (visibility = 'public' OR author_id = current_user_id());

DROP POLICY IF EXISTS route_waypoints_read ON route_waypoints;
CREATE POLICY route_waypoints_read ON route_waypoints FOR SELECT
  USING (EXISTS (SELECT 1 FROM routes r WHERE r.id = route_id AND (r.visibility = 'public' OR r.author_id = current_user_id())));

DROP POLICY IF EXISTS route_votes_read_own ON route_votes;
CREATE POLICY route_votes_read_own ON route_votes FOR SELECT USING (user_id = current_user_id());

DROP POLICY IF EXISTS route_reviews_read ON route_reviews;
CREATE POLICY route_reviews_read ON route_reviews FOR SELECT
  USING (EXISTS (SELECT 1 FROM routes r WHERE r.id = route_id AND r.visibility = 'public') OR user_id = current_user_id());

DROP POLICY IF EXISTS route_drives_read_own ON route_drives;
CREATE POLICY route_drives_read_own ON route_drives FOR SELECT USING (user_id = current_user_id());

DROP POLICY IF EXISTS drive_recordings_read_own ON drive_recordings;
CREATE POLICY drive_recordings_read_own ON drive_recordings FOR SELECT USING (user_id = current_user_id());

DROP POLICY IF EXISTS recording_points_read_own ON recording_points;
CREATE POLICY recording_points_read_own ON recording_points FOR SELECT
  USING (EXISTS (SELECT 1 FROM drive_recordings d WHERE d.id = recording_id AND d.user_id = current_user_id()));

DROP POLICY IF EXISTS drive_sessions_read_own ON drive_sessions;
CREATE POLICY drive_sessions_read_own ON drive_sessions FOR SELECT
  USING (user_id IS NOT NULL AND user_id = current_user_id());

DROP POLICY IF EXISTS drive_events_read_own ON drive_events;
CREATE POLICY drive_events_read_own ON drive_events FOR SELECT
  USING (EXISTS (SELECT 1 FROM drive_sessions s WHERE s.id = session_id AND s.user_id IS NOT NULL AND s.user_id = current_user_id()));

CREATE INDEX IF NOT EXISTS drive_sessions_user_started_idx ON drive_sessions (user_id, started_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS drive_sessions_route_idx        ON drive_sessions (route_id) WHERE route_id IS NOT NULL;

-- =============================================================================
--  Explore feed (Phase 2 E3, 2026-10-18)
-- =============================================================================
--  `/explore` lists published routes from this view (apps/web/src/lib/db/feed.ts).
--  Upvotes are `route_votes` rows written by the API for signed-in users
--  (apps/web/src/lib/db/votes.ts); the trigger above keeps `routes.upvote_count`.
--
--  The view runs with its owner's rights, so it reaches `users` and
--  `drive_sessions` regardless of RLS; it exposes only public routes and the
--  author's public profile fields. `path_preview_geojson` is the path thinned to
--  roughly 30 m (ST_Simplify, 0.0003°) for the cards' static map images, which
--  travel in a URL. `real_drive_count` counts telemetry drives (E0) that were not
--  simulated; `routes.drive_count` belongs to the Phase 3 recorder.
CREATE OR REPLACE VIEW public_route_feed AS
SELECT r.id, r.title, r.description, r.source, r.tags,
       r.distance_m, r.estimated_duration_s, r.is_loop,
       r.upvote_count, r.review_count, r.drive_count, r.avg_rating,
       ST_AsGeoJSON(r.start_point)::jsonb AS start_point_geojson,
       ST_AsGeoJSON(r.bbox)::jsonb        AS bbox_geojson,
       u.handle AS author_handle, u.display_name AS author_name, u.avatar_url AS author_avatar,
       r.created_at,
       -- Added for E3 (new columns go last: CREATE OR REPLACE VIEW cannot reorder).
       r.author_id,
       (SELECT w.name FROM route_waypoints w WHERE w.route_id = r.id AND w.kind = 'start' ORDER BY w.seq LIMIT 1) AS origin_label,
       ST_AsGeoJSON(ST_Simplify(r.path, 0.0003))::jsonb AS path_preview_geojson,
       (SELECT count(*)::int FROM drive_sessions s WHERE s.route_id = r.id AND NOT s.simulated) AS real_drive_count
  FROM routes r
  LEFT JOIN users u ON u.id = r.author_id
 WHERE r.visibility = 'public';

-- =============================================================================
--  Drive polish (Phase 2 D4, 2026-10-19)
-- =============================================================================
--  The second real drive (2026-10-19) arrived with its telemetry intact but the
--  route save at "Start drive" failed silently, so the drive never reached
--  "My drives". The drive screen now retries the save and reports either
--  failure as a `save_failed` event (stage planner | drive, error code); a
--  successful late save re-sends the session start with the route id, which
--  `openDriveSession` fills in on conflict (apps/web/src/lib/db/drives.ts).
ALTER TABLE drive_events DROP CONSTRAINT IF EXISTS drive_events_kind_check;
ALTER TABLE drive_events ADD CONSTRAINT drive_events_kind_check
  CHECK (kind IN ('fix', 'cue', 'off_route', 'on_route', 'guide_requested', 'guide_received', 'guide_failed', 'save_failed', 'end'));

-- =============================================================================
--  Telemetry consent, retention and deletion (Phase 2 E0, decided 2026-10-21)
-- =============================================================================
--  ISSUES.md #18. The user's decisions, implemented here and in the web app:
--
--   1. Notice under "Start drive" and on My drives (DRIVE_TELEMETRY_NOTICE in
--      packages/shared/src/telemetry.ts).
--   2. Retention: full 1 Hz detail for 30 days, then each drive's `fix` events
--      are thinned to the first fix of every minute (all other event kinds are
--      kept), and the whole drive (`drive_sessions` row, events by cascade) is
--      deleted six months after `started_at`. Simulated drives follow the same
--      rules. `retain_drive_telemetry()` below does both passes and is
--      idempotent; `thinned_at` marks sessions already thinned so a nightly run
--      only touches the drives that crossed the 30-day line since the last one.
--   3. Anonymous deletion: drives made without signing in carry the browser's
--      random `client_id`; `DELETE /api/drives?client_id=` removes every session
--      with that id and no `user_id`. Signed-in deletion (`DELETE /api/me/drives`)
--      also covers the device's anonymous drives. Plain DELETEs in
--      apps/web/src/lib/db/drives.ts and users.ts; nothing extra is needed here.
--
--  Scheduling: Supabase ships pg_cron, so the DO block at the end enables it and
--  registers a nightly run (03:17 UTC) when the extension is available; plain
--  PostGIS in CI has no pg_cron and only gets a NOTICE, so this file still
--  applies there. The job runs as the role that applied the schema (the table
--  owner), which bypasses row-level security.
ALTER TABLE drive_sessions ADD COLUMN IF NOT EXISTS thinned_at timestamptz;  -- when fixes were thinned to 1/min
CREATE INDEX IF NOT EXISTS drive_sessions_unthinned_idx ON drive_sessions (started_at) WHERE thinned_at IS NULL;

-- Returns one row of counts. `p_now` exists so a test can move the clock.
CREATE OR REPLACE FUNCTION retain_drive_telemetry(p_now timestamptz DEFAULT now())
RETURNS TABLE (deleted_sessions integer, thinned_sessions integer, deleted_fixes integer) AS $$
DECLARE
  v_deleted_sessions integer := 0;
  v_thinned_sessions integer := 0;
  v_deleted_fixes    integer := 0;
BEGIN
  -- Pass 1: drives older than six months go entirely (drive_events cascade).
  WITH gone AS (
    DELETE FROM drive_sessions
     WHERE started_at < p_now - interval '6 months'
     RETURNING id
  )
  SELECT count(*) INTO v_deleted_sessions FROM gone;

  -- Pass 2: drives older than 30 days keep the first fix of each minute. One
  -- statement: mark the sessions, rank their fixes per minute, drop the rest.
  WITH targets AS (
    UPDATE drive_sessions
       SET thinned_at = p_now
     WHERE thinned_at IS NULL AND started_at < p_now - interval '30 days'
     RETURNING id
  ), ranked AS (
    SELECT e.id,
           row_number() OVER (PARTITION BY e.session_id, date_trunc('minute', e.recorded_at)
                              ORDER BY e.recorded_at, e.id) AS n
      FROM drive_events e
      JOIN targets t ON t.id = e.session_id
     WHERE e.kind = 'fix'
  ), removed AS (
    DELETE FROM drive_events WHERE id IN (SELECT id FROM ranked WHERE n > 1)
    RETURNING id
  )
  SELECT (SELECT count(*) FROM targets), (SELECT count(*) FROM removed)
    INTO v_thinned_sessions, v_deleted_fixes;

  deleted_sessions := v_deleted_sessions;
  thinned_sessions := v_thinned_sessions;
  deleted_fixes    := v_deleted_fixes;
  RETURN NEXT;
END;
$$ LANGUAGE plpgsql;

-- Nightly schedule where pg_cron exists (Supabase); a NOTICE elsewhere (CI).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule('retain-drive-telemetry', '17 3 * * *', 'SELECT retain_drive_telemetry()');
    RAISE NOTICE 'pg_cron job retain-drive-telemetry scheduled (03:17 UTC daily)';
  ELSE
    RAISE NOTICE 'pg_cron is not available on this server; run SELECT retain_drive_telemetry() from an external scheduler';
  END IF;
END $$;
