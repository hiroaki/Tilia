import { describe, expect, it } from "vitest";

import {
  createPhloemHeaders,
  createPhloemRequestBody,
} from "../plugins/x-route-search/helpers.js";

describe("x-route-search helpers", () => {
  it("builds a Phloem request body and auth headers", () => {
    expect(createPhloemRequestBody({
      profile: "car",
      points: [
        { lat: "35.68", lon: "139.76" },
        { lat: 35.69, lon: 139.77 },
      ],
    })).toEqual({
      profile: "car",
      points: [
        { lat: 35.68, lon: 139.76 },
        { lat: 35.69, lon: 139.77 },
      ],
      options: { include_details: true },
    });

    expect(createPhloemHeaders({ apiKey: "secret" })).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer secret",
    });
  });

  it.each(["bike", "foot"])("keeps %s in request body", (profile) => {
    expect(createPhloemRequestBody({
      profile,
      points: [
        { lat: "35.68", lon: "139.76" },
        { lat: 35.69, lon: 139.77 },
      ],
    })).toMatchObject({
      profile,
    });
  });

  it("normalizes known profile identifiers to lowercase in request body", () => {
    expect(createPhloemRequestBody({
      profile: "Foot",
      points: [
        { lat: "35.68", lon: "139.76" },
        { lat: 35.69, lon: 139.77 },
      ],
    })).toMatchObject({
      profile: "foot",
    });
  });

  it("throws when route profile is unknown", () => {
    expect(() => createPhloemRequestBody({
      profile: "horse",
      points: [
        { lat: "35.68", lon: "139.76" },
        { lat: 35.69, lon: 139.77 },
      ],
    })).toThrow(/invalid route profile/i);
  });

  it("throws when routing points include invalid coordinates", () => {
    expect(() => createPhloemRequestBody({
      profile: "car",
      points: [
        { lat: "", lon: "139.76" },
      ],
    })).toThrow("Invalid routing point at index 0");
  });

  it("throws when routing points input is not an array", () => {
    expect(() => createPhloemRequestBody({
      profile: "car",
      points: null,
    })).toThrow("Routing points must be an array");
  });
});
