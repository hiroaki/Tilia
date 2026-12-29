import { generalSymbols } from "./general.js";
import { specialistSymbols } from "./specialist.js";
import { createArtwork } from "./artwork.js";

// Tilia originals, in a 24 × 24 viewBox.
const circle = "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12";
const dot = "M18 12A6 6 0 1 1 6 12A6 6 0 1 1 18 12Z";
const outlines = {
  flag: "M5 21V3M5 4H21L17 9L21 14H5",
  pin: "M12 3L20 10L12 17L4 10ZM12 17V22M10 10H14",
  danger: "M12 3L22 20H2ZM12 10V13M12 16.5v.1",
  water: "M12 2Q7 8 7 11a5 5 0 0 0 10 0Q17 8 12 2ZM3 20q3 -2 9 0t9 0",
  drink: "M5 4H19L17 21H7ZM7 11q2 -2 5 0t5 0",
  food: "M4 3V9Q4 13 10 10V3M7 3V21M18 21V12C13 12 15 3 18 3S22 12 18 12",
  meal: "M2 18H22M4 15a8 8 0 0 1 16 0ZM12 7V4M10 4H14",
  store: "M3 10L5 4H19L21 10q-2 4 -6 0q-3 4 -6 0q-4 4 -6 0M5 12V20H19V12M10 20V15H14V20",
  picnic: "M6 6H18M10 6L4 21M14 6L20 21M2 14H22",
  tent: "M3 20L13 3M21 20L11 3M3 20H21M8 20L12 13L16 20",
  bed: "M3 4V20M3 16H21V20M3 12H21V16M11 12V8H18Q21 8 21 12M6 9h1",
  wc: "M2 6L4 18L7 11L10 18L12 6M22 8C14 0 12 24 22 16",
  parking: "M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM10 17V7H13a3 3 0 0 1 0 6H10",
  fuel: "M3 21H15M5 21V4H13V21M5 10H13M13 13Q17 12 17 16T21 16V8L18 5",
  bike: "M9 16a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0M22 16a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0M5.5 16L10 9H16M18.5 16L15 5H18M12 16L8 6H6",
  peak: "M2 19L9 5L13 12L16 8L22 19ZM6 11L9 13L12 11",
  view: "M2 19L9 10L16 19ZM13 15L17 12L22 19H16M19 6a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
  trail: "M12 2V5M12 11V21M4 5H17L21 8L17 11H4ZM7 21H17",
  bridge: "M2 10H22M3 19a9 7 0 0 1 18 0M4 6V10M12 6V10M20 6V10M3 14V19M21 14V19",
  tunnel: "M3 20V12a9 9 0 0 1 18 0V20H17V12a5 5 0 0 0-10 0V20ZM12 17V20",
  crossing: "M9 3V9H3M15 3V9H21M3 15H9V21M21 15H15V21",
  circleX: circle + "ZM8 8L16 16M8 16L16 8",
  favorite: "M12 21L4 13C1 6 7 1 12 7C17 1 23 6 20 13Z",
  null: circle + "M6 18L18 6",
  sad: circle + "ZM9 9V10M15 9V10M8 16Q12 11 16 16",
  skull: "M9 14V12C2 8 6 2 12 2C18 2 22 8 15 12V14ZM10 8V9M14 8V9M4 16L20 22M4 22L20 16",
  back: "M9 3L3 9L9 15M4 9H15A6 6 0 0 1 15 21H11",
  waypoint: "M12 2L15 9L22 12L15 15L12 22L9 15L2 12L9 9Z",
};

// Letter and number strokes stay the same regardless of the installed fonts.
const letters = [
  "M4 21L12 3L20 21M7 15H17",
  "M6 3V21H13C21 21 21 12 13 12H6M6 3H13C20 3 20 12 13 12",
  "M19 6C15 0 5 3 5 12C5 21 15 24 19 18",
  "M6 3V21H10C22 21 22 3 10 3Z",
];
const digits = [
  "M12 3C4 3 4 21 12 21C20 21 20 3 12 3Z",
  "M7 7L12 3V21M7 21H17",
  "M6 8C6 1 18 1 18 8Q18 11 14 14L6 21H19",
  "M6 3H18L10 11H13C22 11 19 24 7 20",
  "M16 21V3L4 16H20",
  "M18 3H7L6 11C22 5 22 24 6 20",
  "M16 3Q6 6 6 15A6 6 0 1 0 18 15A6 6 0 1 0 6 15",
  "M5 4H19L10 21",
  "M12 11C5 11 5 3 12 3C19 3 19 11 12 11C4 11 4 21 12 21C20 21 20 11 12 11Z",
  "M8 21Q18 18 18 9A6 6 0 1 0 6 9A6 6 0 1 0 18 9",
];

// Display only. No symbol ID or GPX name is assigned to the fallback.
export const defaultFlag = createArtwork({
  color: "#576B80",
  paths: [{ d: "M5 21V3", strokeWidth: 2.2 }, { d: "M5 3L22 9L5 15Z", fill: true }],
});

function outline(shape, color) {
  return { color, paths: [{ d: outlines[shape], strokeWidth: 2.2 }] };
}

function symbol(id, name, category, artwork) {
  return Object.freeze({ id, name, category, ...createArtwork(artwork) });
}

function variants(name, path, category = "Shapes") {
  const colors = { Blue: "#1864BD", Green: "#008564", Red: "#CC3942" };
  const id = name.toLowerCase().replaceAll(" ", "-");
  return Object.entries(colors).map(([suffix, color]) =>
    symbol(id + "-" + suffix.toLowerCase(), name + ", " + suffix, category, { color, paths: [path] }));
}

export const symbolCategories = Object.freeze([
  "Markers", "Nature", "Services", "Food & Sights", "Outdoors",
  "Transport", "Aviation & Radio", "Marine", "Hunting & Fishing", "Shapes",
  "Contacts", "Geocaching", "Letters & Numbers",
]);

// The pinned GPSBabel table is in case-sensitive ASCII order, independent
// of locale and of the order in which artwork is registered.
export const symbols = Object.freeze([
  symbol("flag", "Flag", "Markers", outline("flag", "#33475B")),
  symbol("flag-blue", "Flag, Blue", "Markers", outline("flag", "#1864BD")),
  symbol("flag-red", "Flag, Red", "Markers", outline("flag", "#CC3942")),
  symbol("flag-green", "Flag, Green", "Markers", outline("flag", "#008564")),
  symbol("pin-blue", "Pin, Blue", "Markers", outline("pin", "#1864BD")),
  symbol("danger-area", "Danger Area", "Markers", outline("danger", "#C33629")),
  symbol("water-source", "Water Source", "Nature", outline("water", "#007EA6")),
  symbol("drinking-water", "Drinking Water", "Services", outline("drink", "#007EA6")),
  symbol("food-source", "Food Source", "Food & Sights", outline("food", "#B45016")),
  symbol("restaurant", "Restaurant", "Food & Sights", outline("meal", "#B45016")),
  symbol("convenience-store", "Convenience Store", "Services", outline("store", "#B45016")),
  symbol("picnic-area", "Picnic Area", "Food & Sights", outline("picnic", "#197452")),
  symbol("campground", "Campground", "Outdoors", outline("tent", "#197452")),
  symbol("lodging", "Lodging", "Services", outline("bed", "#7051A4")),
  symbol("restroom", "Restroom", "Services", outline("wc", "#7051A4")),
  symbol("parking-area", "Parking Area", "Transport", outline("parking", "#1864BD")),
  symbol("gas-station", "Gas Station", "Transport", outline("fuel", "#33475B")),
  symbol("bike-trail", "Bike Trail", "Outdoors", outline("bike", "#1864BD")),
  symbol("summit", "Summit", "Nature", outline("peak", "#8C5637")),
  symbol("scenic-area", "Scenic Area", "Nature", outline("view", "#197452")),
  symbol("trail-head", "Trail Head", "Nature", outline("trail", "#197452")),
  symbol("bridge", "Bridge", "Transport", outline("bridge", "#33475B")),
  symbol("tunnel", "Tunnel", "Transport", outline("tunnel", "#33475B")),
  symbol("crossing", "Crossing", "Transport", outline("crossing", "#33475B")),
  ...variants("Block", { d: "M4 4H20V20H4Z", fill: true }),
  symbol("circle-with-x", "Circle with X", "Shapes", outline("circleX", "#33475B")),
  ...variants("Circle", { d: circle + "Z", strokeWidth: 2.2 }),
  ...variants("Diamond", { d: "M12 2L22 12L12 22L2 12Z", strokeWidth: 2.2 }),
  symbol("dot-white", "Dot, White", "Shapes", {
    color: "#FFFFFF",
    paths: [{ d: dot, fill: true }, { d: dot, strokeWidth: 2.2, color: "#33475B" }],
  }),
  symbol("favorite", "Favorite", "Markers", outline("favorite", "#CC3942")),
  ...letters.flatMap((d, i) => variants("Letter " + "ABCD"[i], { d, strokeWidth: 2.2 }, "Letters & Numbers")),
  symbol("null", "Null", "Markers", outline("null", "#576B80")),
  ...digits.flatMap((d, i) => variants("Number " + i, { d, strokeWidth: 2.2 }, "Letters & Numbers")),
  ...variants("Oval", { d: "M22 12A10 6 0 1 1 2 12A10 6 0 1 1 22 12Z", strokeWidth: 2.2 }),
  symbol("pin-green", "Pin, Green", "Markers", outline("pin", "#008564")),
  symbol("pin-red", "Pin, Red", "Markers", outline("pin", "#CC3942")),
  ...variants("Rectangle", { d: "M2 6H22V18H2Z", strokeWidth: 2.2 }),
  symbol("sad-face", "Sad Face", "Markers", outline("sad", "#33475B")),
  symbol("skull-and-crossbones", "Skull and Crossbones", "Markers", outline("skull", "#33475B")),
  ...variants("Square", { d: "M4 4H20V20H4Z", strokeWidth: 2.2 }),
  symbol("tracback-point", "TracBack Point", "Markers", outline("back", "#007EA6")),
  ...variants("Triangle", { d: "M12 3L22 20H2Z", strokeWidth: 2.2 }),
  symbol("waypoint", "Waypoint", "Markers", outline("waypoint", "#7051A4")),
  ...generalSymbols.concat(specialistSymbols).map(item => symbol(item.id, item.name, item.category, item)),
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const byName = new Map(symbols.map(item => [item.name.toLowerCase(), item]));

export function resolveSymbol(value) {
  if (typeof value !== "string") return defaultFlag;
  return byName.get(value.trim().toLowerCase()) ?? defaultFlag;
}
