# Scorer fixtures

Real Mapbox Directions v5 responses (driving profile, `steps=true`,
`annotations=distance,duration,speed,maxspeed`, `overview=full`), trimmed to
the fields `directions-parse.ts` reads. Recorded 2026-10-09.

| File | Route | Why |
|---|---|---|
| `cat-and-fiddle.json` | Macclesfield → Buxton on the A537 | Famous twisty A-road (tagged `trunk`), 50 mph limit, towns at both ends. |
| `m23-motorway.json` | Pease Pottage → Hooley on the M23 | Straight, fast, 70 mph; the anti-pattern for enthusiasts. |
| `brighton-urban-loop.json` | 4 km-radius loop north from Brighton centre | The known issue: a loop that stays on 20/30 mph city streets. |
| `ditchling-rural-loop.json` | 8 km-radius loop north from Ditchling | A Weald loop on B-roads and lanes with villages at 30 mph. |

The loops use the B4 via-point geometry (`loopViaPoints(origin, 0, r)`).
Re-record with a Mapbox token if the parser needs new fields; never commit the token.
