#!/usr/bin/env node
/**
 * Applies db/schema.sql to DATABASE_URL.
 *
 *   npm run db:apply                      # uses apps/web/.env.local or the shell env
 *   DATABASE_URL=postgres://... npm run db:apply
 *
 * The schema is idempotent (IF NOT EXISTS / CREATE OR REPLACE), so re-running
 * after edits is safe. Uses postgres.js's `file()` which sends the whole file
 * as one simple-protocol query, so multi-statement functions work.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(here, "../../../db/schema.sql");
const envPath = resolve(here, "../.env.local");

// Minimal .env.local loader so the script works without extra tooling.
if (!process.env.DATABASE_URL && existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !(match[1] in process.env)) process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

/** Mirror of src/lib/db/normalize-url.ts: percent-encode a raw password so the URL parses. */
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

const url = process.env.DATABASE_URL ? normalizeDatabaseUrl(process.env.DATABASE_URL.trim()) : undefined;
if (!url) {
  console.error("DATABASE_URL is not set. Start the DB (docker compose up -d) and add DATABASE_URL to apps/web/.env.local.");
  process.exit(1);
}

// The schema is idempotent, so "already exists, skipping" notices are expected noise.
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
try {
  await sql.file(schemaPath);
  const [{ version }] = await sql`SELECT postgis_full_version() AS version`;
  const tables = await sql`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
  `;
  console.log(`Applied ${schemaPath}`);
  console.log(`PostGIS: ${version.split(" ").slice(0, 2).join(" ")}`);
  console.log(`Tables: ${tables.map((t) => t.tablename).join(", ")}`);
} catch (error) {
  console.error("Failed to apply schema:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await sql.end();
}
