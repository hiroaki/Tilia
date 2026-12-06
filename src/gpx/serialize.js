import { normalizeGpxDocument } from "./document.js";

function escapeXml(value, field) {
  const text = String(value);
  for (const character of text) {
    const code = character.codePointAt(0);
    if (!(code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff)
        || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff))) {
      throw new Error(`Invalid XML character in GPX ${field}`);
    }
  }
  // XML normalizes literal carriage returns before parsing character references.
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#xD;");
}

function formatTimestamp(value, field) {
  if (value === null) return null;
  const date = new Date(value);
  if (!Number.isInteger(value) || !Number.isFinite(date.getTime())
      || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) {
    throw new Error(`GPX ${field} cannot be represented as an ISO timestamp`);
  }
  return date.toISOString();
}

export function formatGpxDecimal(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("GPX decimal must be finite");
  const text = String(value);
  if (!/[eE]/.test(text)) return text;
  const [signedCoefficient, exponent] = text.toLowerCase().split("e");
  const negative = signedCoefficient.startsWith("-");
  const coefficient = negative ? signedCoefficient.slice(1) : signedCoefficient;
  const digits = coefficient.replace(".", "");
  const position = (coefficient.includes(".") ? coefficient.indexOf(".") : coefficient.length) + Number(exponent);
  const expanded = position <= 0 ? `0.${"0".repeat(-position)}${digits}`
    : position >= digits.length ? digits + "0".repeat(position - digits.length)
      : `${digits.slice(0, position)}.${digits.slice(position)}`;
  return `${negative ? "-" : ""}${expanded}`;
}

// Validate supported raw text before normalization can trim XML-invalid whitespace.
function validateText(source) {
  const check = (value, path, fields) => {
    for (const field of fields) if (value?.[field] != null) escapeXml(value[field], `${path}.${field}`);
  };
  check(source.metadata, "metadata", ["name", "description"]);
  for (const [ti, track] of (source.tracks ?? []).entries()) {
    check(track, `tracks[${ti}]`, ["name", "description"]);
    for (const [si, segment] of (track.segments ?? []).entries()) {
      for (const [pi, point] of (segment.points ?? []).entries()) {
        check(point, `tracks[${ti}].segments[${si}].points[${pi}]`, ["name", "description", "symbol"]);
      }
    }
  }
  for (const [ri, route] of (source.routes ?? []).entries()) {
    check(route, `routes[${ri}]`, ["name", "description"]);
    for (const [pi, point] of (route.points ?? []).entries()) check(point, `routes[${ri}].points[${pi}]`, ["name", "description", "symbol"]);
  }
  for (const [wi, point] of (source.waypoints ?? []).entries()) check(point, `waypoints[${wi}]`, ["name", "description", "symbol"]);
}

export function serializeGpxSource(source, { creator = "Tilia", includeBounds = false } = {}) {
  const document = normalizeGpxDocument(source);
  validateText(source);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<gpx version="1.1" creator="${escapeXml(creator, "creator")}" xmlns="http://www.topografix.com/GPX/1/1">`,
  ];
  const metadata = [];
  const bounds = includeBounds ? { minlat: Infinity, minlon: Infinity, maxlat: -Infinity, maxlon: -Infinity } : null;
  const emit = (output, indent, tag, value, field) => {
    if (value !== null && value !== undefined && value !== "") output.push(`${indent}<${tag}>${escapeXml(value, field)}</${tag}>`);
  };
  const names = (output, value, indent, path) => {
    emit(output, indent, "name", value.name, `${path}.name`);
    emit(output, indent, "desc", value.description, `${path}.description`);
  };
  const point = (value, indent, tag, path) => {
    const { lat } = value;
    const lon = value.lon === 180 ? -180 : value.lon;
    if (bounds) {
      bounds.minlat = Math.min(bounds.minlat, lat);
      bounds.minlon = Math.min(bounds.minlon, lon);
      bounds.maxlat = Math.max(bounds.maxlat, lat);
      bounds.maxlon = Math.max(bounds.maxlon, lon);
    }
    lines.push(`${indent}<${tag} lat="${formatGpxDecimal(lat)}" lon="${formatGpxDecimal(lon)}">`);
    emit(lines, `${indent}  `, "ele", value.elevation === null ? null : formatGpxDecimal(value.elevation), `${path}.elevation`);
    emit(lines, `${indent}  `, "time", formatTimestamp(value.timestamp, `${path}.timestamp`), `${path}.timestamp`);
    names(lines, value, `${indent}  `, path);
    emit(lines, `${indent}  `, "sym", value.symbol, `${path}.symbol`);
    lines.push(`${indent}</${tag}>`);
  };
  names(metadata, document.metadata, "    ", "metadata");
  emit(metadata, "    ", "time", formatTimestamp(document.metadata.timestamp, "metadata.timestamp"), "metadata.timestamp");
  document.waypoints.forEach((value, wi) => point(value, "  ", "wpt", `waypoints[${wi}]`));
  document.routes.forEach((route, ri) => {
    lines.push("  <rte>");
    names(lines, route, "    ", `routes[${ri}]`);
    route.points.forEach((value, pi) => point(value, "    ", "rtept", `routes[${ri}].points[${pi}]`));
    lines.push("  </rte>");
  });
  document.tracks.forEach((track, ti) => {
    lines.push("  <trk>");
    names(lines, track, "    ", `tracks[${ti}]`);
    track.segments.forEach((segment, si) => {
      lines.push("    <trkseg>");
      segment.points.forEach((value, pi) => point(value, "      ", "trkpt", `tracks[${ti}].segments[${si}].points[${pi}]`));
      lines.push("    </trkseg>");
    });
    lines.push("  </trk>");
  });
  if (bounds && bounds.minlat !== Infinity) {
    const attributes = Object.entries(bounds).map(([name, value]) => `${name}="${formatGpxDecimal(value)}"`);
    metadata.push(`    <bounds ${attributes.join(" ")}/>`);
  }
  // The header slot keeps metadata ahead of points without moving the serialized body.
  if (metadata.length) lines[0] += `\n  <metadata>\n${metadata.join("\n")}\n  </metadata>`;
  lines.push("</gpx>");
  return lines.join("\n");
}
