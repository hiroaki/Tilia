import { describe, expect, it, vi } from "vitest";

import { requestPhloemRoutes } from "../plugins/x-route-search/client.js";
import legacy from "./fixtures/route-search/phloem/legacy.json";
import details from "./fixtures/route-search/phloem/details.json";

function createJsonResponse(payload, { status = 200 } = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

describe("x-route-search client", () => {
  it("returns normalized routes from a successful response", async () => {
    const fetchImpl = vi.fn(async () => createJsonResponse({
      route: {
        geometry: {
          type: "LineString",
          coordinates: [[139.76, 35.68], [139.77, 35.69]],
        },
        distance_meters: 1234,
        duration_seconds: 567,
        provider: "graphhopper",
        warnings: [],
      },
    }));

    const result = await requestPhloemRoutes({
      endpoint: "http://127.0.0.1:3000/route",
      profile: "car",
      points: [{ lat: 35.68, lon: 139.76 }, { lat: 35.69, lon: 139.77 }],
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      ...legacy.request,
      options: { include_details: true },
    });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      provider: "graphhopper",
      distanceMeters: 1234,
      durationSeconds: 567,
    });
    expect(result.locale).toBeNull();
    expect(result).not.toHaveProperty("payload");
  });

  it("sends details, locale and existing options once and snapshots inputs before awaiting the response", async () => {
    const points = structuredClone(details.request.points);
    const options = { locale: "ja-JP", avoid: ["toll"] };
    let finish;
    const fetchImpl = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const search = requestPhloemRoutes({ endpoint: "https://phloem.test/route", profile: "car", points, options, fetchImpl });
    points[0].lat = 0;
    points.push({ lat: 0, lon: 0 });
    options.locale = "en-US";
    finish(createJsonResponse(details.response));

    const result = await search;
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      ...details.request,
      options: { ...details.request.options, avoid: ["toll"] },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ profile: "car", points: details.request.points, locale: "ja-JP" });
    expect(result.candidates[0].snappedWaypoints.items[0].lat).not.toBe(result.points[0].lat);
  });

  it.each([undefined, 123])("leaves locale out and does not retry for a legacy response (%s)", async locale => {
    const fetchImpl = vi.fn(async () => createJsonResponse(legacy.response));
    const result = await requestPhloemRoutes({
      ...legacy.request, endpoint: "https://phloem.test/route", options: { locale }, fetchImpl,
    });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).options).toEqual({ include_details: true });
    expect(result.candidates[0].instructions.status).toBe("missing");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("accepts compatible candidate arrays and exposes diagnostics when no geometry can be used", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(createJsonResponse({ routes: [legacy.response.route, details.response.route] }))
      .mockResolvedValueOnce(createJsonResponse({ routes: [{ geometry: null }] }));
    const input = { ...legacy.request, endpoint: "https://phloem.test/route", fetchImpl };
    expect((await requestPhloemRoutes(input)).candidates).toHaveLength(2);
    await expect(requestPhloemRoutes(input)).rejects.toMatchObject({
      code: "invalid_response",
      details: { diagnostics: [{ code: "invalid_geometry", sourceIndex: 0 }] },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("maps upstream error envelopes to thrown errors", async () => {
    const fetchImpl = vi.fn(async () => createJsonResponse({
      error: {
        code: "upstream_error",
        message: "Cannot find point 0",
        details: { provider: "graphhopper" },
      },
    }, { status: 502 }));

    await expect(requestPhloemRoutes({
      endpoint: "http://127.0.0.1:3000/route",
      profile: "car",
      points: [{ lat: 35.68, lon: 139.76 }, { lat: 35.69, lon: 139.77 }],
      fetchImpl,
    })).rejects.toMatchObject({
      message: "Cannot find point 0",
      code: "upstream_error",
      status: 502,
      details: { provider: "graphhopper" },
    });
  });

  it("throws a timeout error for aborted requests", async () => {
    const fetchImpl = vi.fn(async (_url, options) => {
      await new Promise(resolve => options.signal.addEventListener("abort", resolve, { once: true }));
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    });

    await expect(requestPhloemRoutes({
      endpoint: "http://127.0.0.1:3000/route",
      profile: "car",
      points: [{ lat: 35.68, lon: 139.76 }, { lat: 35.69, lon: 139.77 }],
      timeoutMs: 1,
      fetchImpl,
    })).rejects.toThrow(/timed out/i);
  });

  it("throws a clear error for successful but non-JSON responses", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok", {
      status: 200,
      headers: {
        "content-type": "text/plain",
      },
    }));

    await expect(requestPhloemRoutes({
      endpoint: "http://127.0.0.1:3000/route",
      profile: "car",
      points: [{ lat: 35.68, lon: 139.76 }, { lat: 35.69, lon: 139.77 }],
      fetchImpl,
    })).rejects.toMatchObject({
      code: "invalid_response",
      status: 200,
    });
  });

  it.each(["bike", "foot"])("forwards %s profile without remapping", async (profile) => {
    const fetchImpl = vi.fn(async () => createJsonResponse({
      route: {
        geometry: {
          type: "LineString",
          coordinates: [[139.76, 35.68], [139.77, 35.69]],
        },
        distance_meters: 500,
        duration_seconds: 120,
        provider: "graphhopper",
        warnings: [],
      },
    }));

    await requestPhloemRoutes({
      endpoint: "http://127.0.0.1:3000/route",
      profile,
      points: [{ lat: 35.68, lon: 139.76 }, { lat: 35.69, lon: 139.77 }],
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const requestOptions = fetchImpl.mock.calls[0][1];
    expect(JSON.parse(requestOptions.body)).toMatchObject({
      profile,
    });
  });

  it("rejects unknown profiles before issuing a request", async () => {
    const fetchImpl = vi.fn();

    await expect(requestPhloemRoutes({
      endpoint: "http://127.0.0.1:3000/route",
      profile: "horse",
      points: [{ lat: 35.68, lon: 139.76 }, { lat: 35.69, lon: 139.77 }],
      fetchImpl,
    })).rejects.toThrow(/invalid route profile/i);

    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
