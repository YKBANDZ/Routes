/**
 * Shared plumbing for server-side Mapbox calls (Geocoding, Directions).
 *
 * The public token (pk.) carries the default scopes needed for both APIs. A
 * secret token is not required for reads, so one token serves client map
 * rendering and server routing until usage justifies separating them.
 */
import "server-only";

import { getEnv } from "@/lib/env";

export class MapboxError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "MapboxError";
  }
}

/** Returns the token or throws a MapboxError(503) so callers can map it to "maps_unconfigured". */
export function getMapboxToken(): string {
  const token = getEnv().NEXT_PUBLIC_MAPBOX_TOKEN;
  if (!token) throw new MapboxError(503, "NEXT_PUBLIC_MAPBOX_TOKEN is not set.");
  return token;
}

/** GET a Mapbox endpoint and parse JSON, with a bounded timeout. */
export async function mapboxGet<T>(url: URL, timeoutMs = 10_000): Promise<T> {
  url.searchParams.set("access_token", getMapboxToken());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    const body = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
    if (!response.ok || body === null) {
      throw new MapboxError(response.status, body?.message ?? `Mapbox request failed (${response.status})`);
    }
    return body;
  } catch (error) {
    if (error instanceof MapboxError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new MapboxError(504, `Mapbox request timed out after ${timeoutMs} ms`);
    }
    throw new MapboxError(0, error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
  }
}

/** Tiny in-memory TTL cache for idempotent lookups (geocodes, directions). Per server instance. */
export class TtlCache<V> {
  private readonly store = new Map<string, { value: V; expires: number }>();
  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
  ) {}

  get(key: string): V | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V): void {
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expires: Date.now() + this.ttlMs });
  }
}
