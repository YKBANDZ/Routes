/**
 * Mapbox on the phone (@rnmapbox/maps): the public token is set once per
 * process from EXPO_PUBLIC_MAPBOX_TOKEN. Screens check `MAPBOX_CONFIGURED`
 * before rendering a MapView so a build without a token degrades to a notice.
 */
import Mapbox from "@rnmapbox/maps";

import { MAPBOX_TOKEN } from "@/lib/config";

export const MAPBOX_CONFIGURED = MAPBOX_TOKEN.length > 0;

if (MAPBOX_CONFIGURED) {
  void Mapbox.setAccessToken(MAPBOX_TOKEN);
  // Usage telemetry is Mapbox's; the drive telemetry is ours (lib/telemetry).
  Mapbox.setTelemetryEnabled(false);
}

export { Mapbox };
