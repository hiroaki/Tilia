import { watchGpxSymbols } from "../contracts/gpx-symbol-set.js";
import { gpxDomainKey } from "../../domains/keys.js";
import { gpxLayerColorKey } from "../contracts/gpx-layer-color.js";
import { createGpxLayerColors } from "../../gpx/layer-colors.js";
import { createGpxRenderer } from "../../gpx/renderer.js";
import { gpxRouteLineVisibilityKey } from "../contracts/gpx-route-line-visibility.js";

export default Object.freeze({ id: "tilia-gpx-renderer", requires: ["tilia-gpx-domain"], async setup(context) {
  context.domains.require(gpxDomainKey);
  context.styles.use({ id: "tilia-gpx-map", href: new URL("../../gpx/map.css", import.meta.url).href });
  const colors = createGpxLayerColors(context);
  context.services.provide(gpxLayerColorKey, colors);
  const routeLines = context.services.require(gpxRouteLineVisibilityKey);
  routeLines.subscribe(context.scope, ({ entryId }) => context.rendering.retry(entryId));
  const renderer = createGpxRenderer(colors, routeLines);
  await watchGpxSymbols(context, renderer.setSymbolResolver);
  if (context.scope.alive) context.renderers.register(gpxDomainKey, renderer);
} });
