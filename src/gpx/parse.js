import { forwardAbort, signalAborted, signalReason } from "../ownership/abort.js";
import { normalizeGpxDocument } from "./document.js";
import { assertHardLimit, DEFAULT_ADVISORY_LIMITS, resolveAdvisoryLimits, resolveHardLimits } from "./limits.js";
import { assertXmlComplexity } from "./xml-complexity.js";

export const MAX_ROUTES_PER_GPX = DEFAULT_ADVISORY_LIMITS.maxRoutes;
export const MAX_ROUTE_POINTS_PER_ROUTE = DEFAULT_ADVISORY_LIMITS.maxRoutePointsPerRoute;

const GPX_1_1_NAMESPACE = "http://www.topografix.com/GPX/1/1";
const PARSER_ERROR_NAMESPACES = [
  "http://www.w3.org/1999/xhtml",
  "http://www.mozilla.org/newlayout/xml/parsererror.xml",
];

// GPX import policy:
// - Be tolerant of harmless producer deviations for interoperability. In
//   particular, a missing namespace, version, or creator is accepted.
// - Reject input when required geometry or structural interpretation cannot be
//   trusted, and never silently replace or drop invalid geometry.
// - Optional metadata may be ignored when invalid if geometry remains valid.
// - Do not interpret foreign structures as GPX merely because names match.
// - Reject DOCTYPE declarations before XML parsing; GPX does not need custom
//   entities, and entity handling must not depend on the DOM parser in use.
// This is intentionally narrower than complete GPX 1.1 schema validation.

function readText(file, { signal, scope } = {}) {
  if (signal !== undefined && signalAborted(signal)) return Promise.reject(signalReason(signal));
  return new Promise((resolve, reject) => {
    let reader, forwarding, settled = false, abortFailure;
    const clear = () => {
      forwarding?.signal.removeEventListener("abort", abort);
      forwarding?.dispose();
      if (reader) { reader.onload = null; reader.onerror = null; reader.onabort = null; }
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      try { clear(); } catch (cleanup) { error = error === undefined ? cleanup : new AggregateError([error, cleanup], "GPX read and listener cleanup failed", { cause: cleanup }); }
      if (error !== undefined) reject(error); else resolve(value);
    };
    const abort = () => {
      const reason = forwarding ? signalReason(forwarding.signal) : new DOMException("Read cancelled", "AbortError");
      abortFailure = undefined;
      try { if (reader?.readyState === 1) reader.abort(); } catch (error) { abortFailure = error; }
      finish(reason);
      // Scope disposal retries a failed native cancellation and retains its error.

    };
    const dispose = () => {
      let failure = abortFailure;
      try { if (reader?.readyState === 1) { reader.abort(); failure = undefined; abortFailure = undefined; } } catch (error) { failure = error; }
      finish(new DOMException("Read scope closed", "AbortError")); clear();
      if (failure) throw failure;
    };
    scope?.defer(dispose, { label: "gpx-reader", retry: "safe" });
    try {
      reader = new FileReader();
      forwarding = forwardAbort([...(signal === undefined ? [] : [signal]), ...(scope ? [scope.signal] : [])], { scope });
      reader.onload = () => finish(undefined, String(reader.result || ""));
      reader.onerror = () => finish(reader.error || new Error("Failed to read file"));
      reader.onabort = () => finish(forwarding.signal.aborted
        ? signalReason(forwarding.signal) : new DOMException("Read cancelled", "AbortError"));
      forwarding.signal.addEventListener("abort", abort, { once: true });
      if (forwarding.signal.aborted) { abort(); return; }
      scope?.assertAlive(); reader.readAsText(file);
    } catch (error) { finish(error); }
  });
}

function elementNamespace(node) {
  return node?.namespaceURI || "";
}

function isElementNamed(node, tagName, namespace) {
  return node?.nodeType === 1
    && (node.localName === tagName || node.nodeName === tagName)
    && elementNamespace(node) === namespace;
}

function* directChildren(node, tagName, namespace) {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isElementNamed(child, tagName, namespace)) yield child;
  }
}

function getDirectChildren(node, tagName, namespace) {
  return Array.from(directChildren(node, tagName, namespace));
}

function getDirectChildText(node, tagName, namespace) {
  const child = directChildren(node, tagName, namespace).next().value;
  return child ? String(child.textContent || "").trim() : undefined;
}

function hasParserError(doc) {
  if (!doc) {
    return true;
  }
  // Browsers may return either a parser-error document or a partially retained
  // document containing a diagnostic element. Only known browser diagnostic
  // namespaces are searched; same-named application data is not an error.
  const root = doc.documentElement;
  if (root?.localName === "parsererror" || root?.nodeName === "parsererror") {
    return true;
  }
  return PARSER_ERROR_NAMESPACES.some((namespace) =>
    (doc.getElementsByTagNameNS?.(namespace, "parsererror")?.length || 0) > 0);
}

function validateRoot(doc, fileName) {
  const root = doc?.documentElement;
  if (!root || (root.localName !== "gpx" && root.nodeName !== "gpx")) {
    throw new Error(`Invalid GPX root in ${fileName}: expected <gpx>`);
  }

  const namespace = elementNamespace(root);
  // Namespace-free GPX is a deliberate compatibility exception. A different
  // non-empty namespace is not safely interpretable as GPX 1.1.
  if (namespace !== "" && namespace !== GPX_1_1_NAMESPACE) {
    throw new Error(`Unsupported GPX namespace in ${fileName}: ${namespace}`);
  }

  if (root.hasAttribute("version")) {
    const version = root.getAttribute("version").trim();
    if (version !== "1.1") {
      throw new Error(`Unsupported GPX version in ${fileName}: ${version || "empty"}`);
    }
  }

  return { root, namespace };
}

function assertTotalPoints(root, namespace, limits, fileName) {
  let count = 0;
  function countChildren(node, name) {
    for (const point of directChildren(node, name, namespace)) {
      count += 1;
      assertHardLimit(limits, "maxTotalPoints", count, fileName);
    }
  }
  countChildren(root, "wpt");
  for (const route of directChildren(root, "rte", namespace)) countChildren(route, "rtept");
  for (const track of directChildren(root, "trk", namespace)) {
    for (const segment of directChildren(track, "trkseg", namespace)) countChildren(segment, "trkpt");
  }
}

function parseCoordinate(pointNode, attributeName, minimum, maximum, context, fileName) {
  if (!pointNode.hasAttribute(attributeName)) {
    throw new Error(`Missing ${attributeName} on ${context} in ${fileName}`);
  }
  const trimmedValue = pointNode.getAttribute(attributeName).trim();
  if (trimmedValue === "") {
    throw new Error(`Invalid ${attributeName} on ${context} in ${fileName}: empty value`);
  }

  // Accept an unambiguous decimal/exponent notation, but do not infer GPX
  // coordinates from JavaScript-only hexadecimal, binary, or octal syntax.
  const decimalNumberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  if (!decimalNumberPattern.test(trimmedValue)) {
    throw new Error(`Invalid ${attributeName} on ${context} in ${fileName}: ${trimmedValue}`);
  }

  const value = Number(trimmedValue);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid ${attributeName} on ${context} in ${fileName}: ${trimmedValue}`);
  }
  if (value < minimum || value > maximum) {
    throw new Error(`${attributeName} out of range on ${context} in ${fileName}: ${trimmedValue}`);
  }
  return value;
}

function parsePointCoordinates(pointNode, context, fileName) {
  return {
    lat: parseCoordinate(pointNode, "lat", -90, 90, context, fileName),
    // Tilia deliberately accepts both antimeridian representations and does
    // not normalize 180 to -180.
    lon: parseCoordinate(pointNode, "lon", -180, 180, context, fileName),
  };
}

function parseGpxDateTime(value) {
  if (value == null || value === "") {
    return undefined;
  }
  // A timezone is required for conversion to an absolute timestamp. XSD
  // permits it to be omitted, but assigning one implicitly would change the
  // meaning of otherwise valid geometry, so such optional metadata is ignored.
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) {
    return undefined;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = "", zone, sign, offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const isEndOfDay = hour === 24;
  const hasZeroFraction = fraction === "" || /^\.0+$/.test(fraction);
  if (year === 0 || month < 1 || month > 12 || minute > 59 || second > 59 || hour > 24
    || (isEndOfDay && (minute !== 0 || second !== 0 || !hasZeroFraction))) {
    return undefined;
  }
  // Date.UTC treats years 0 through 99 as 1900 through 1999. Start from a
  // safe year and set the full year explicitly so early years retain their
  // meaning both during calendar validation and timestamp conversion.
  const calendarDate = new Date(0);
  calendarDate.setUTCHours(0, 0, 0, 0);
  calendarDate.setUTCFullYear(year, month, 0);
  const daysInMonth = calendarDate.getUTCDate();
  if (day < 1 || day > daysInMonth) {
    return undefined;
  }

  let offsetMinutes = 0;
  if (zone !== "Z") {
    const offsetHours = Number(offsetHourText);
    const offsetRemainder = Number(offsetMinuteText);
    if (offsetHours > 14 || offsetRemainder > 59 || (offsetHours === 14 && offsetRemainder !== 0)) {
      return undefined;
    }
    offsetMinutes = ((offsetHours * 60) + offsetRemainder) * (sign === "+" ? 1 : -1);
  }

  const milliseconds = Number((fraction.slice(1) + "000").slice(0, 3));
  const parsedDate = new Date(0);
  parsedDate.setUTCHours(0, 0, 0, 0);
  parsedDate.setUTCFullYear(year, month - 1, day);
  // XSD dateTime permits 24:00:00 only with zero lower-order components; it
  // denotes the first instant of the following day. Apply it after setting the
  // full year so rollover is preserved for years 0001 through 0099 as well.
  parsedDate.setUTCHours(hour, minute, second, milliseconds);
  const timestamp = parsedDate.getTime() - (offsetMinutes * 60_000);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function parseOptionalElevation(node, namespace) {
  const text = getDirectChildText(node, "ele", namespace);
  if (text == null || text === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}
function supportedText(node, namespace) {
  const fields = {};
  for (const [xml, key] of [["name", "name"], ["desc", "description"], ["sym", "symbol"]]) {
    const value = getDirectChildText(node, xml, namespace);
    if (value !== undefined) fields[key] = value;
  }
  return fields;
}
function parsePoint(node, namespace, context, fileName) {
  return { ...parsePointCoordinates(node, context, fileName), ...supportedText(node, namespace),
    elevation: parseOptionalElevation(node, namespace),
    timestamp: parseGpxDateTime(getDirectChildText(node, "time", namespace)) ?? null };
}
function parseTracks(root, namespace, fileName) {
  return getDirectChildren(root, "trk", namespace).map((node, ti) => ({
    ...supportedText(node, namespace),
    segments: getDirectChildren(node, "trkseg", namespace).map((segment, si) => ({
      points: getDirectChildren(segment, "trkpt", namespace).map((point, pi) =>
        parsePoint(point, namespace, `trkpt #${pi + 1} in segment #${si + 1} of track #${ti + 1}`, fileName)),
    })),
  }));
}
function parseRoutes(root, namespace, fileName, { maxRoutes, maxRoutePointsPerRoute }) {
  const nodes = getDirectChildren(root, "rte", namespace);
  if (maxRoutes !== null && nodes.length > maxRoutes) {
    throw new Error(`Too many GPX routes in ${fileName}: ${nodes.length} > ${maxRoutes}`);
  }
  return nodes.map((node, ri) => {
    const points = getDirectChildren(node, "rtept", namespace);
    if (maxRoutePointsPerRoute !== null && points.length > maxRoutePointsPerRoute) {
      throw new Error(`Too many route points in GPX route #${ri + 1} of ${fileName}: ${points.length} > ${maxRoutePointsPerRoute}`);
    }
    return { ...supportedText(node, namespace), points: points.map((point, pi) =>
      parsePoint(point, namespace, `rtept #${pi + 1} in route #${ri + 1}`, fileName)) };
  });
}
function parseWaypoints(root, namespace, fileName) {
  return getDirectChildren(root, "wpt", namespace).map((node, i) => parsePoint(node, namespace, `wpt #${i + 1}`, fileName));
}

function resolveRouteLimits({ routeLimits, enforceImportLimits = true }) {
  return enforceImportLimits
    ? resolveAdvisoryLimits(routeLimits, "routeLimits")
    : { maxRoutes: null, maxRoutePointsPerRoute: null };
}

export function parseGpxText(xmlText, options = {}) {
  return parseLimitedGpxText(xmlText, options, resolveHardLimits(options.hardLimits), resolveRouteLimits(options));
}

function parseLimitedGpxText(xmlText, options, hardLimits, routeLimits) {
  const { fileName = "track.gpx", createDomParser = () => new DOMParser() } = options;
  const source = String(xmlText);
  assertHardLimit(hardLimits, "maxXmlCodeUnits", source.length, fileName);
  assertXmlComplexity(source, hardLimits, fileName);
  const parseErrors = [];
  const parser = createDomParser({ onError(message) { parseErrors.push(message); } });
  let doc;
  try {
    doc = parser.parseFromString(source, "application/xml");
  } catch {
    throw new Error(`Invalid GPX XML: ${fileName}`);
  }
  if (hasParserError(doc) || parseErrors.length > 0) {
    throw new Error(`Invalid GPX XML: ${fileName}`);
  }

  const { root, namespace } = validateRoot(doc, fileName);
  assertTotalPoints(root, namespace, hardLimits, fileName);
  const metadata = directChildren(root, "metadata", namespace).next().value;
  return normalizeGpxDocument({
    name: fileName,
    metadata: metadata ? { ...supportedText(metadata, namespace), timestamp: parseGpxDateTime(getDirectChildText(metadata, "time", namespace)) ?? null } : {},
    tracks: parseTracks(root, namespace, fileName),
    routes: parseRoutes(root, namespace, fileName, routeLimits),
    waypoints: parseWaypoints(root, namespace, fileName),
  });
}

export async function parseGpxFile(file, options = {}) {
  const { signal, scope } = options;
  const check = () => { if (signal !== undefined && signalAborted(signal)) throw signalReason(signal); };
  check();
  scope?.assertAlive();
  const { fileName = file.name ?? "track.gpx", createDomParser } = options;
  const hardLimits = resolveHardLimits(options.hardLimits);
  assertHardLimit(hardLimits, "maxFileBytes", file.size, fileName);
  const routeLimits = resolveRouteLimits(options);
  const xmlText = await readText(file, { signal, scope });
  check();
  scope?.assertAlive();
  const parsed = parseLimitedGpxText(xmlText, { fileName, createDomParser }, hardLimits, routeLimits);
  check();
  return parsed;
}
