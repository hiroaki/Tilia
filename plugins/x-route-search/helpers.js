import { isValidLatitude, isValidLongitude, parseCoordinateValue } from "./coordinates.js";
import { isKnownRouteProfileId, normalizeProfileId } from "./profiles.js";

export function createPhloemRequestBody({ profile, points, options = {} }) {
  const normalizedProfile = normalizeProfileId(profile);
  if (!isKnownRouteProfileId(normalizedProfile)) {
    throw new Error("Invalid route profile");
  }

  if (!Array.isArray(points)) {
    throw new Error("Routing points must be an array");
  }

  const normalizedPoints = points.map((point, index) => {
    const lat = parseCoordinateValue(point?.lat);
    const lon = parseCoordinateValue(point?.lon);
    if (!isValidLatitude(lat) || !isValidLongitude(lon)) {
      throw new Error(`Invalid routing point at index ${index}`);
    }
    return { lat, lon };
  });

  const { locale, ...otherOptions } = options ?? {};
  return {
    profile: normalizedProfile,
    points: normalizedPoints,
    options: {
      ...otherOptions,
      include_details: true,
      ...(typeof locale === "string" ? { locale } : {}),
    },
  };
}

export function createPhloemHeaders({ apiKey } = {}) {
  const headers = {
    "Content-Type": "application/json",
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}
