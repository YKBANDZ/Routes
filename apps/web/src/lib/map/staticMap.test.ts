import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LngLat } from "@routes/shared";

import { encodePolyline, staticRouteMapUrl, thinLine } from "./staticMap";

describe("encodePolyline", () => {
  it("matches the reference example from the algorithm's specification", () => {
    // Google's documented example, given there as (lat, lng) pairs.
    const coords: LngLat[] = [
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ];
    assert.equal(encodePolyline(coords), "_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  });

  it("encodes a single point and an empty line", () => {
    assert.equal(encodePolyline([]), "");
    // 50.9216 → 5092160 → 0x9B6680 → chunks 0,20,25,22,9 → "_sxuH"; -0.1144 → -11440 → "~iU".
    assert.equal(encodePolyline([[-0.1144, 50.9216]]), "_sxuH~iU");
  });
});

describe("thinLine", () => {
  const line: LngLat[] = Array.from({ length: 1001 }, (_, i) => [i / 1000, i / 1000]);

  it("returns a copy when the line already fits", () => {
    const short = line.slice(0, 5);
    const out = thinLine(short, 10);
    assert.deepEqual(out, short);
    assert.notEqual(out, short);
  });

  it("keeps the first and last points and spaces the rest evenly", () => {
    const out = thinLine(line, 11);
    assert.equal(out.length, 11);
    assert.deepEqual(out[0], line[0]);
    assert.deepEqual(out[10], line[1000]);
    assert.deepEqual(out[5], line[500]);
  });

  it("refuses to keep fewer than two points", () => {
    assert.throws(() => thinLine(line, 1), RangeError);
  });
});

describe("staticRouteMapUrl", () => {
  const loop: LngLat[] = [
    [-0.1144, 50.9216],
    [-0.12, 50.93],
    [-0.1144, 50.9216],
  ];

  it("builds a Mapbox Static Images URL with the path and a start pin", () => {
    const url = staticRouteMapUrl({ coordinates: loop, token: "pk.test" });
    assert.ok(url);
    assert.match(url, /^https:\/\/api\.mapbox\.com\/styles\/v1\/mapbox\/dark-v11\/static\//);
    assert.match(url, /path-4\+f59e0b-0\.95\(/);
    assert.match(url, /,pin-s\+f59e0b\(-0\.11440,50\.92160\)\/auto\/640x320@2x\?/);
    assert.match(url, /access_token=pk\.test$/);
  });

  it("returns null for a line with fewer than two points", () => {
    assert.equal(staticRouteMapUrl({ coordinates: [loop[0]], token: "pk.test" }), null);
  });

  it("thins a long, wiggly route until the URL fits Mapbox's limit", () => {
    const wiggly: LngLat[] = Array.from({ length: 5000 }, (_, i) => [-1.5 + Math.sin(i) * 0.3, 52.8 + Math.cos(i * 1.3) * 0.3]);
    const url = staticRouteMapUrl({ coordinates: wiggly, token: "pk.test", startPin: false });
    assert.ok(url);
    assert.ok(url.length <= 8192, `url is ${url.length} chars`);
    assert.ok(url.length > 4000, "should keep as much of the line as fits");
  });
});
