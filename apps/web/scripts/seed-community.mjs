#!/usr/bin/env node
/**
 * Seeds a few public community routes so the C2 lookup has something to find.
 *
 *   npm run db:seed                       # uses apps/web/.env.local or the shell env
 *   DATABASE_URL=postgres://... npm run db:seed
 *
 * Idempotent: routes are matched by title and skipped when present. The
 * geometry comes from the recorded Mapbox fixtures used by the scorer tests,
 * so the seeded routes are real roads.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, "../src/lib/curation/__fixtures__");
const envPath = resolve(here, "../.env.local");

if (!process.env.DATABASE_URL && existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !(match[1] in process.env)) process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

function normalizeDatabaseUrl(raw) {
  const match = raw.match(/^(postgres(?:ql)?:\/\/)([^@/]*?)(?::(.*))?@([^@]+)$/s);
  if (!match) return raw;
  const [, scheme, user, password = "", rest] = match;
  let safePassword;
  try {
    safePassword = encodeURIComponent(decodeURIComponent(password));
  } catch {
    safePassword = encodeURIComponent(password);
  }
  return `${scheme}${user}${password ? `:${safePassword}` : ""}@${rest}`;
}

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set (apps/web/.env.local or the shell env).");
  process.exit(1);
}

const SEED_USER = { handle: "routes-seed", display_name: "Routes seed routes" };

const ROUTES = [
  {
    fixture: "ditchling-rural-loop",
    title: "Ditchling Beacon and the Weald loop",
    description: "B-roads and lanes north of Ditchling with villages at 30; a gentle Weald circuit.",
    tags: ["b_road_mix", "winding_country_lanes", "loop"],
    upvote_count: 4,
  },
  {
    fixture: "cat-and-fiddle",
    title: "Cat and Fiddle: Macclesfield to Buxton",
    description: "The A537 over the moors. Twisty, open, 50 mph limit.",
    tags: ["mountain_pass", "aggressive_twisties"],
    upvote_count: 9,
  },
  {
    fixture: "brighton-urban-loop",
    title: "Brighton suburbs loop",
    description: "A short loop through Brighton's northern suburbs. Mostly 20/30 mph streets.",
    tags: ["urban_streets"],
    upvote_count: 0,
  },
];

const sql = postgres(normalizeDatabaseUrl(process.env.DATABASE_URL), { prepare: false, max: 1, connect_timeout: 15 });

try {
  const [user] = await sql`
    INSERT INTO users (handle, display_name) VALUES (${SEED_USER.handle}, ${SEED_USER.display_name})
    ON CONFLICT (handle) DO UPDATE SET display_name = EXCLUDED.display_name
    RETURNING id
  `;

  for (const r of ROUTES) {
    const existing = await sql`SELECT id FROM routes WHERE title = ${r.title} LIMIT 1`;
    if (existing.length > 0) {
      console.log(`skip   ${r.title} (exists)`);
      continue;
    }
    const data = JSON.parse(readFileSync(resolve(fixtures, `${r.fixture}.json`), "utf8"));
    const route = data.routes[0];
    const [row] = await sql`
      INSERT INTO routes (author_id, source, visibility, title, description, path, estimated_duration_s, tags, upvote_count)
      VALUES (
        ${user.id}, 'imported', 'public', ${r.title}, ${r.description},
        ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(route.geometry)}), 4326),
        ${Math.round(route.duration)}, ${r.tags}, ${r.upvote_count}
      )
      RETURNING id, round(distance_m) AS distance_m, is_loop
    `;
    console.log(`insert ${r.title} → ${row.id} (${row.distance_m} m, loop=${row.is_loop})`);
  }

  const [{ count }] = await sql`SELECT count(*)::int AS count FROM routes WHERE visibility = 'public'`;
  console.log(`public routes: ${count}`);
} finally {
  await sql.end();
}
