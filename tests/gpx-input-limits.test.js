import { DOMParser } from "@xmldom/xmldom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ADVISORY_LIMITS, DEFAULT_HARD_LIMITS, resolveAdvisoryLimits, resolveHardLimits } from "../src/gpx/limits.js";
import { MAX_ROUTES_PER_GPX, MAX_ROUTE_POINTS_PER_ROUTE, parseGpxFile, parseGpxText } from "../src/gpx/parse.js";
import { createScopeController } from "../src/ownership/index.js";
import { createGpxProvider } from "../src/plugins/domains/gpx-provider.js";

const createDomParser = ({ onError }) => new DOMParser({ onError: (_level, message) => onError(message) });
const waypoint = '<wpt lat="1" lon="2"/>';
const route = '<rte><rtept lat="1" lon="2"/></rte>';

afterEach(() => vi.unstubAllGlobals());

describe("GPX input settings", () => {
  it.each([
    ["advisoryLimits", DEFAULT_ADVISORY_LIMITS, resolveAdvisoryLimits, "a non-negative safe integer or null", [-1, 1.5, NaN, Infinity, "2", true, 2 ** 53]],
    ["hardLimits", DEFAULT_HARD_LIMITS, resolveHardLimits, "a positive safe integer", [0, null, -1, 1.5, NaN, Infinity, "2", true, 2 ** 53]],
  ])("merges and validates each %s field", (name, defaults, resolve, description, invalid) => {
    for (const field of Object.keys(defaults)) {
      expect(resolve({ [field]: undefined })).toEqual(defaults);
      const options = { [field]: Number.MAX_SAFE_INTEGER };
      const limits = resolve(options);
      options[field] = 1;
      expect(limits).toEqual({ ...defaults, [field]: Number.MAX_SAFE_INTEGER });
      expect(Object.isFrozen(limits)).toBe(true);
      for (const value of invalid) expect(() => resolve({ [field]: value })).toThrow(new TypeError(`${name}.${field} must be ${description}`));
    }
    for (const value of [null, [], "", 0, false, new Date()]) {
      expect(() => resolve(value)).toThrow(new TypeError(`${name} must be a plain object`));
    }
    expect(() => resolve({ typo: undefined })).toThrow(new TypeError(`Unknown GPX limit: ${name}.typo`));
  });

  it("keeps the legacy constants and accepts individual advisory overrides", () => {
    expect([MAX_ROUTES_PER_GPX, MAX_ROUTE_POINTS_PER_ROUTE]).toEqual([20, 100]);
    const parse = (body, routeLimits, enforceImportLimits) =>
      parseGpxText(`<gpx>${body}</gpx>`, { createDomParser, routeLimits, enforceImportLimits });
    expect(parse("<rte/>".repeat(21), { maxRoutes: 21 }).routes).toHaveLength(21);
    expect(parse("<rte/>".repeat(21), { maxRoutes: null }).routes).toHaveLength(21);
    expect(() => parse(route, { maxRoutes: 0 })).toThrow(/Too many GPX routes.*1 > 0/);
    expect(() => parse(route, { maxRoutes: null, maxRoutePointsPerRoute: 0 })).toThrow(/Too many route points.*1 > 0/);
    expect(() => parse("<rte/>".repeat(21), { maxRoutePointsPerRoute: null })).toThrow(/Too many GPX routes.*21 > 20/);
    const points = `<rte>${'<rtept lat="1" lon="2"/>'.repeat(101)}</rte>`;
    expect(parse(points, { maxRoutePointsPerRoute: null }).routes[0].points).toHaveLength(101);
    expect(parse(points, { maxRoutePointsPerRoute: 101 }).routes[0].points).toHaveLength(101);
    expect(parse(route, { maxRoutes: 0, maxRoutePointsPerRoute: 0 }, false).routes).toHaveLength(1);
    expect(() => parse(route, { maxRoutes: "0" })).toThrow(new TypeError("routeLimits.maxRoutes must be a non-negative safe integer or null"));
    expect(() => createGpxProvider({ advisoryLimits: { maxRoutes: false } })).toThrow(TypeError);
  });
});

describe("GPX input hard limits", () => {
  it.each([
    ["maxXmlCodeUnits", "<gpx>日本𠮷</gpx>", "<gpx>日本𠮷a</gpx>", 15],
    ["maxXmlElements", `<gpx><extensions>${"<x/>".repeat(256)}</extensions></gpx>`,
      `<gpx><extensions>${"<x/>".repeat(257)}</extensions></gpx>`, 258],
    ["maxXmlDepth", `<gpx>${"<x>".repeat(48)}<x/>${"</x>".repeat(48)}</gpx>`,
      `<gpx>${"<x>".repeat(49)}<x/>${"</x>".repeat(49)}</gpx>`, 50],
    ["maxXmlAttributesPerElement", '<gpx xmlns:x="urn:x" a="> = \'"/>',
      '<gpx xmlns:x="urn:x" a="> = \'" x:b = "3"/>', 2],
  ])("enforces %s before DOMParser", (field, accepted, rejected, limit) => {
    const create = vi.fn(createDomParser);
    const options = { fileName: "boundary.gpx", hardLimits: { [field]: limit }, createDomParser: create };
    expect(parseGpxText(accepted, options).name).toBe("boundary.gpx");
    expect(create).toHaveBeenCalledOnce();
    create.mockClear();
    expect(() => parseGpxText(rejected, options)).toThrow(`boundary.gpx: ${field} (${limit + 1} > ${limit})`);
    expect(create).not.toHaveBeenCalled();
  });

  it("checks UTF-16 length before inspecting XML markup", () => {
    const create = vi.fn(createDomParser);
    expect(() => parseGpxText("<!DOCTYPE gpx><gpx/>", { hardLimits: { maxXmlCodeUnits: 1 }, createDomParser: create }))
      .toThrow(/maxXmlCodeUnits/);
    expect(create).not.toHaveBeenCalled();
  });

  it("counts only adopted points and checks the sum before extracting point attributes", () => {
    const xml = `<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:x="urn:x">
      ${waypoint}${route}<trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk>
      <extensions>${waypoint}${route}</extensions><x:wpt/><rte><x:rtept/></rte>
      <trk><x:trkseg><trkpt/></x:trkseg></trk><wpt xmlns=""/>
    </gpx>`;
    const options = { createDomParser, hardLimits: { maxTotalPoints: 3 } };
    const data = parseGpxText(xml, options);
    expect(data.waypoints).toHaveLength(1);
    expect(data.routes.map(({ points }) => points.length)).toEqual([1, 0]);
    expect(data.tracks.map(({ segments }) => segments.length)).toEqual([1, 0]);

    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const readPoint = vi.spyOn(doc.getElementsByTagName("wpt")[0], "hasAttribute");
    const create = vi.fn(() => ({ parseFromString: () => doc }));
    for (const routeOptions of [
      { routeLimits: { maxRoutes: null, maxRoutePointsPerRoute: null } },
      { routeLimits: { maxRoutes: 0, maxRoutePointsPerRoute: 0 }, enforceImportLimits: false },
    ]) {
      expect(() => parseGpxText(xml, { ...routeOptions, hardLimits: { maxTotalPoints: 2 }, createDomParser: create }))
        .toThrow(/maxTotalPoints \(3 > 2\)/);
    }
    expect(create).toHaveBeenCalledTimes(2);
    expect(readPoint).not.toHaveBeenCalled();
  });

  it.each([
    "<gpx><x a=bare/></gpx>",
    '<gpx><x a="unclosed/></gpx>',
    '<gpx><x a="<x/>"/></gpx>',
    "<gpx><x></other></gpx>",
    "<gpx><x / ></gpx>",
    "<gpx><!--unclosed</gpx>",
    "<gpx><![CDATA[unclosed</gpx>",
    "<?unclosed <gpx/>",
  ])("rejects ambiguous markup before creating a DOM parser: %s", (xml) => {
    const create = vi.fn(createDomParser);
    expect(() => parseGpxText(xml, { createDomParser: create })).toThrow("Invalid GPX XML");
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps XML, DOCTYPE, and coordinate checks active with advisory checks disabled", () => {
    const options = { createDomParser, enforceImportLimits: false, routeLimits: { maxRoutes: 0 } };
    expect(() => parseGpxText("<!DOCTYPE gpx><gpx/>", options)).toThrow(/DOCTYPE/);
    expect(() => parseGpxText("<gpx/><gpx/>", options)).toThrow(/Invalid GPX XML/);
    expect(() => parseGpxText("<gpx><wpt/></gpx>", options)).toThrow(/Missing lat/);
  });

  it("uses byte size before FileReader, propagates parser options and preserves cancellation precedence", async () => {
    const xml = `<gpx><metadata><name>日本𠮷</name></metadata>${route}</gpx>`;
    const file = new File([xml], "unicode.gpx");
    expect(file.size - xml.length).toBe(6);
    const readAsText = vi.fn(function () { this.result = xml; this.onload(); });
    const reader = vi.fn(function () { this.readAsText = readAsText; });
    vi.stubGlobal("FileReader", reader);
    const owner = createScopeController();
    try {
      const options = { createDomParser, scope: owner.scope, hardLimits: { maxFileBytes: file.size - 1 } };
      await expect(parseGpxFile(file, options)).rejects.toThrow(/maxFileBytes/);
      await expect(parseGpxFile(new Blob([xml]), options)).rejects.toThrow(/maxFileBytes/);
      const reason = new Error("cancelled");
      await expect(parseGpxFile(file, { ...options, signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
      expect(reader).not.toHaveBeenCalled();
      expect(readAsText).not.toHaveBeenCalled();

      options.hardLimits.maxFileBytes = file.size;
      options.hardLimits.maxXmlCodeUnits = xml.length;
      await expect(parseGpxFile(file, { ...options, routeLimits: { maxRoutes: 0 } })).rejects.toThrow(/Too many GPX routes/);
      await expect(parseGpxFile(file, { ...options, routeLimits: { maxRoutes: 0 }, enforceImportLimits: false }))
        .resolves.toMatchObject({ name: "unicode.gpx", metadata: { name: "日本𠮷" } });
      expect(reader).toHaveBeenCalledTimes(2);
      expect(readAsText).toHaveBeenCalledTimes(2);
    } finally {
      await owner.close();
    }
  });
});
