import { createArtwork } from "./artwork.js";
import { symbols, resolveSymbol } from "./catalog.js";
import { validPath } from "./path.js";

const maxBytes = 256 * 1024;
const byId = new Map(symbols.map(item => [item.id, item]));
const validColor = value => typeof value === "string" && /^#[a-fA-F0-9]{6}$/.test(value);
const validId = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const text = value => typeof value === "string" && value.length <= 256 && value.trim().length > 0;
const record = (value, fields) => value !== null && typeof value === "object" &&
  !Array.isArray(value) && Object.keys(value).every(key => fields.includes(key));

function validPaintedPath(path) {
  if (!record(path, ["d", "fill", "strokeWidth", "color"]) || !validPath(path.d)) return false;
  const { fill = false, strokeWidth = 0, color } = path;
  if (color !== undefined && !validColor(color)) return false;
  if (typeof fill !== "boolean" || !Number.isFinite(strokeWidth)) return false;
  return strokeWidth === 0 ? fill : strokeWidth >= 0.5 && strokeWidth <= 4;
}

function readIcon(item, standard) {
  if (!record(item, ["id", "color", "paths"])) return null;
  const { color = standard.color, paths } = item;
  if (!validColor(color)) return null;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 4) return null;
  if (!paths.every(validPaintedPath)) return null;
  return Object.freeze({ ...standard, ...createArtwork({ color, paths }) });
}

// JSON gives each consumer a bounded, detached snapshot without retaining plugin objects.
function parseSet(json) {
  if (typeof json !== "string" || json.length > maxBytes || new TextEncoder().encode(json).length > maxBytes) {
    throw new TypeError("Expected a GPX symbol set JSON string up to 256 KiB");
  }
  const set = JSON.parse(json);
  if (!record(set, ["version", "id", "name", "author", "license", "icons"]) ||
      set.version !== 1 || !validId(set.id) || ![set.name, set.author, set.license].every(text) ||
      !Array.isArray(set.icons) || set.icons.length > 310) throw new TypeError("Invalid GPX symbol set");
  const overrides = new Map(), seen = new Set();
  let invalid = 0;
  for (const item of set.icons) {
    const id = item?.id;
    if (!validId(id)) { invalid++; continue; }
    if (seen.has(id)) { overrides.delete(id); invalid++; continue; }
    seen.add(id);
    const standard = byId.get(id);
    if (!standard) continue;
    const icon = readIcon(item, standard);
    if (icon) overrides.set(id, icon);
    else invalid++;
  }
  return { overrides, invalid };
}

export function createSymbolResolver(provider, report = () => {}) {
  if (!provider) return resolveSymbol;
  let result;
  try {
    const json = provider.getSet();
    // Consume a mistaken async rejection without accepting a late result.
    // parseSet rejects the non-string immediately through the usual diagnostic.
    if (typeof json?.then === "function") void Promise.resolve(json).catch(() => {});
    result = parseSet(json);
  } catch {
    report(new Error("Cannot read GPX symbol set. Using standard symbols."));
    return resolveSymbol;
  }
  const { overrides, invalid } = result;
  if (invalid) report(new Error(`Ignored invalid GPX symbol entries (${invalid}).`));
  return value => {
    const standard = resolveSymbol(value);
    return overrides.get(standard.id) ?? standard;
  };
}
