export const DEFAULT_ADVISORY_LIMITS = Object.freeze({
  maxRoutes: 20,
  maxRoutePointsPerRoute: 100,
});

export const DEFAULT_HARD_LIMITS = Object.freeze({
  maxFileBytes: 10 * 1024 * 1024,
  maxXmlCodeUnits: 10 * 1024 * 1024,
  maxXmlElements: 400_000,
  maxXmlDepth: 256,
  maxXmlAttributesPerElement: 256,
  maxTotalPoints: 100_000,
});

export const gpxInputLimits = Symbol("GPX input limits");

function mergeLimits(options, defaults, path, isValid, description) {
  if (options === undefined || options === defaults) return defaults;
  const prototype = options !== null && typeof options === "object" && Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${path} must be a plain object`);
  }
  const limits = { ...defaults };
  for (const key of Reflect.ownKeys(options)) {
    const field = `${path}.${String(key)}`;
    if (!Object.hasOwn(defaults, key)) throw new TypeError(`Unknown GPX limit: ${field}`);
    const value = options[key];
    if (value === undefined) continue;
    if (!isValid(value)) throw new TypeError(`${field} must be ${description}`);
    limits[key] = value;
  }
  return Object.freeze(limits);
}

export function resolveAdvisoryLimits(options, path = "advisoryLimits") {
  return mergeLimits(options, DEFAULT_ADVISORY_LIMITS, path,
    (value) => value === null || (Number.isSafeInteger(value) && value >= 0),
    "a non-negative safe integer or null");
}

export function resolveHardLimits(options) {
  return mergeLimits(options, DEFAULT_HARD_LIMITS, "hardLimits",
    (value) => Number.isSafeInteger(value) && value > 0, "a positive safe integer");
}

export function assertHardLimit(limits, key, actual, fileName) {
  if (actual > limits[key]) {
    throw new Error(`GPX hard limit exceeded in ${fileName}: ${key} (${actual} > ${limits[key]})`);
  }
}
