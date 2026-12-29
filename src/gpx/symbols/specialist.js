// Original 24 × 24 artwork for the five specialist categories.
const air = "#245786";
const water = "#007EA6";
const ink = "#33475B";
const earth = "#8C5637";
const green = "#197452";
const violet = "#7051A4";
const red = "#C33629";
const amber = "#A66900";

// The two quadratic halves keep the anchor curve within the v1 control point limits.
const anchor = "M15 6A3 3 0 1 1 9 6A3 3 0 1 1 15 6M12 9V21M8 11H16M3 15Q7.5 21 12 21Q16.5 21 21 15M3 18V14H6M18 14H21V18";
const hex = "M2 12L7 4H17L22 12L17 20H7Z";
const dog = "M5 13H11L15 7L17 11H22L20 14H15L13 16H6Z";
const face = "M5 12Q5 21 12 21Q19 21 19 12M9 13V14M15 13V14";

function line(id, name, category, color, d) {
  return { id, name, category, color, paths: [{ d, strokeWidth: 2.2 }] };
}

const navy = "#263B50";
const diamond = "M12 1.5L22.5 12L12 22.5L1.5 12Z";
const palette = {
  Amber: amber, Black: "#182435", Blue: "#1864BD", Green: "#008564",
  Orange: "#BE4C09", Red: "#CC2941", Violet: violet, White: "#FFFFFF",
};

function whiteShape(d) {
  return [{ d, fill: true }, { d, strokeWidth: 2.2, color: navy }];
}

// Tilia convention: the first color is above the diagonal. Reverse pairs
// use opposite slopes. Red/green pairs also need a dark dividing line.
function navaid(top, bottom, diagonal) {
  const suffix = bottom ? top + "/" + bottom : top;
  let paths;
  if (bottom) {
    const divider = bottom === "White" || top === "White" ? "" : diagonal;
    paths = [
      { d: diamond, fill: true },
      { d: diagonal + "L12 22.5Z", fill: true, color: palette[bottom] },
      { d: diamond + divider, strokeWidth: 1.7, color: navy },
    ];
  } else {
    paths = top === "White" ? whiteShape(diamond)
      : [{ d: diamond + "M10.5 10.5V13.5H13.5V10.5Z", fill: true }];
  }
  return {
    id: "navaid-" + suffix.toLowerCase().replace("/", "-"),
    name: "Navaid, " + suffix, category: "Marine", color: palette[top], paths,
  };
}

const rising = "M5.5 16L21 10.5L22.5 12";
const falling = "M1.5 12L3 10.5L18.5 16";

export const specialistSymbols = [
  // Aviation & Radio
  line("airport", "Airport", "Aviation & Radio", air,
    "M12 3V21M3 14L12 8L21 14M8 21L12 18L16 21"),
  line("first-approach-fix", "First approach fix", "Aviation & Radio", air,
    "M12 21V13M3 5L12 13L21 5M8 3H16M8 21H16"),
  line("glider-area", "Glider Area", "Aviation & Radio", air,
    "M2 7L12 10L22 7M12 4V19M8 17H16"),
  line("heliport", "Heliport", "Aviation & Radio", air,
    "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM9 8V16M15 8V16M9 12H15"),
  line("localizer-outer-marker", "Localizer Outer Marker", "Aviation & Radio", air,
    "M3 12L9 5H15L21 12L15 19H9ZM12 8V16M9 12H15"),
  line("missed-approach-point", "Missed approach point", "Aviation & Radio", air,
    "M6 21V9A6 6 0 0 1 18 9V16M14 12L18 16L22 12"),
  line("non-directional-beacon", "Non-directional beacon", "Aviation & Radio", air,
    "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12Z"),
  line("parachute-area", "Parachute Area", "Aviation & Radio", air,
    "M2 11A10 9 0 0 1 22 11ZM7 11Q12 2 17 11M2 11L12 21L22 11M12 11V21"),
  line("private-field", "Private Field", "Aviation & Radio", air,
    "M4 21L8 3H16L20 21M10 16V8H12A2 2 0 0 1 12 12H10"),
  line("radio-beacon", "Radio Beacon", "Aviation & Radio", air,
    "M12 8V21M7 6Q3 10 7 14M17 6Q21 10 17 14M4 2Q0 6 2 12M20 2Q24 6 22 12M8 21H16"),
  line("seaplane-base", "Seaplane Base", "Aviation & Radio", water,
    "M12 2V16M3 12L12 6L21 12M8 16H16M2 20Q5 18 9 20T16 20T22 20"),
  line("short-tower", "Short Tower", "Aviation & Radio", ink,
    "M5 21L12 9L19 21ZM12 9V4M8 5H16"),
  line("soft-field", "Soft Field", "Aviation & Radio", green,
    "M7 3H17L20 16H4ZM12 6V12M3 20H6M11 20H13M18 20H21"),
  line("tacan", "TACAN", "Aviation & Radio", air,
    "M12 2L22 19H2ZM12 10V15M9 10H15"),
  line("tall-tower", "Tall Tower", "Aviation & Radio", ink,
    "M6 21L12 3L18 21ZM5 8H19M4 13H20M9 13L16 20"),
  line("ultralight-area", "Ultralight Area", "Aviation & Radio", air,
    "M2 12L12 3L22 12L12 9ZM12 10V17M6 15L12 18H19M9 21H10M17 21H18"),
  line("vhf-omni-range", "VHF Omni-range", "Aviation & Radio", air,
    hex + "M9 9L12 15L15 9"),
  line("vor-dme", "VOR-DME", "Aviation & Radio", air,
    hex + "M9 9H15V15H9Z"),
  line("vor-tacan", "VOR/TACAN", "Aviation & Radio", air,
    hex + "M12 8L16 15H8Z"),

  // Marine
  line("anchor", "Anchor", "Marine", water, anchor),
  line("anchor-prohibited", "Anchor Prohibited", "Marine", red, anchor + "M3 21L21 3"),
  line("beacon", "Beacon", "Marine", water,
    "M6 21L9 10H15L18 21ZM10 5H14M4 3L6 6M20 3L18 6M8 15H16"),
  line("bell", "Bell", "Marine", water,
    "M4 17H20L18 13V10A6 6 0 0 0 6 10V13ZM12 4V2M10 20Q12 22 14 20"),
  line("boat-ramp", "Boat Ramp", "Marine", water,
    "M2 16L21 21M5 5L21 9L17 14L7 11ZM12 6L13 3L18 4L17 8"),
  line("bottom-conditions", "Bottom Conditions", "Marine", water,
    "M2 6Q5 3 9 6T16 6T22 6M2 18L8 12L12 15L16 10L22 18ZM8 21H16"),
  {
    id: "buoy-white", name: "Buoy, White", category: "Marine", color: "#FFFFFF",
    paths: whiteShape("M9 3H15L18 14H21L18 20H6L3 14H6ZM6 14H18"),
  },
  line("coast-guard", "Coast Guard", "Marine", water,
    "M3 4L12 2L21 4V12L12 22L3 12ZM12 6V16M8 9H16M7 12Q12 18 17 12"),
  line("controlled-area", "Controlled Area", "Marine", amber,
    "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM9 8V16M15 8V16"),
  line("diver-down-flag-1", "Diver Down Flag 1", "Marine", red,
    "M3 22V4H21V17H3M4 4L20 17"),
  line("diver-down-flag-2", "Diver Down Flag 2", "Marine", air,
    "M3 22V4H21L16 11L21 17H3M11 4V17"),
  line("dock", "Dock", "Marine", water,
    "M3 5H21V9H3ZM7 9V17M17 9V17M2 20Q5 18 9 20T16 20T22 20"),
  line("dropoff", "Dropoff", "Marine", water,
    "M2 6H10L14 20H22M18 3V13M15 10L18 13L21 10"),
  line("horn", "Horn", "Marine", amber,
    "M3 10H8L17 4V20L8 14H3ZM8 10V14M21 9V15"),
  line("light", "Light", "Marine", amber,
    "M12 2V6M12 18V22M2 12H6M18 12H22M5 5L7 7M17 17L19 19M19 5L17 7M7 17L5 19M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12Z"),
  line("man-overboard", "Man Overboard", "Marine", red,
    "M15 7A3 3 0 1 1 9 7A3 3 0 1 1 15 7ZM3 8L8 14H16L21 8M12 14V18M2 20Q5 18 9 20T16 20T22 20"),
  line("marina", "Marina", "Marine", water,
    "M3 16V4L12 13L21 4V16M2 20Q5 18 9 20T16 20T22 20"),
  navaid("Amber"),
  navaid("Black"),
  navaid("Blue"),
  navaid("Green"),
  navaid("Green", "Red", rising),
  navaid("Green", "White", rising),
  navaid("Orange"),
  navaid("Red"),
  navaid("Red", "Green", falling),
  navaid("Red", "White", falling),
  navaid("Violet"),
  navaid("White"),
  navaid("White", "Green", falling),
  navaid("White", "Red", rising),
  line("reef", "Reef", "Marine", water,
    "M2 18Q7 15 12 18T22 18M4 13L8 7L11 11L15 3L21 14"),
  line("restricted-area", "Restricted Area", "Marine", red,
    "M12 2L22 12L12 22L2 12ZM8 8L16 16M8 16L16 8"),
  line("shipwreck", "Shipwreck", "Marine", ink,
    "M3 8L20 15L15 19L5 15ZM11 11L15 3M11 4L17 7M2 21H22"),
  line("tide-current-prediction-station", "Tide/Current Prediction Station", "Marine", water,
    "M12 4V13M8 7L12 3L16 7M3 16Q7 13 12 16T21 16M3 21Q7 18 12 21T21 21"),
  line("u-marina", "U Marina", "Marine", water,
    "M3 4V11Q3 16 7 16Q11 16 11 11V4M15 16V5L18 10L21 5V16M3 21H21"),
  line("u-stump", "U stump", "Marine", water,
    "M4 3V8Q4 12 8 12Q12 12 12 8V3M17 6V13L21 10M4 21L7 16H17L21 21Z"),

  // Hunting & Fishing
  line("animal-tracks", "Animal Tracks", "Hunting & Fishing", earth,
    "M3 14L5 5L9 13L7 18ZM14 8L19 3L21 12L17 16ZM5 21H8M17 19H20"),
  line("bait-and-tackle", "Bait and Tackle", "Hunting & Fishing", green,
    "M15 8V16A6 6 0 0 1 3 16V12L7 15M18 5A3 3 0 1 1 12 5A3 3 0 1 1 18 5Z"),
  line("big-game", "Big Game", "Hunting & Fishing", earth,
    "M3 3V9L9 13M7 4V10M21 3V9L15 13M17 4V10M8 13L12 21L16 13ZM10 9H14"),
  line("blind", "Blind", "Hunting & Fishing", green,
    "M3 21V8L12 3L21 8V21M4 10H20M4 15H20M8 21V16"),
  line("blood-trail", "Blood Trail", "Hunting & Fishing", red,
    "M9 3Q0 13 4 18Q9 23 14 18Q18 14 9 3ZM19 5V7M21 11V12"),
  line("cover", "Cover", "Hunting & Fishing", green,
    "M2 19Q1 10 7 12C5 2 18 2 17 12Q23 10 22 19ZM12 13V19"),
  line("covey", "Covey", "Hunting & Fishing", earth,
    "M2 5Q5 5 7 9Q9 5 12 5M11 11Q14 11 16 15Q18 11 22 11M2 16Q5 16 7 20Q9 16 12 16"),
  line("dog-pointing", "Dog Pointing", "Hunting & Fishing", earth,
    dog + "M5 13L2 9M6 16L5 21M13 16V19H17"),
  line("dog-running", "Dog Running", "Hunting & Fishing", earth,
    dog + "M5 13L2 13M6 16L2 20M13 16L20 19M3 6H9"),
  line("dog-sitting", "Dog Sitting", "Hunting & Fishing", earth,
    "M8 21H20M10 21Q4 19 9 13L14 9L16 4L18 8L22 9L19 12H16V21M9 18L3 15"),
  line("dog-treed", "Dog Treed", "Hunting & Fishing", earth,
    "M3 21L7 14L10 8L15 6L14 11H11L8 17L10 21M8 15L14 13M19 21V4L15 2M19 9L22 6"),
  line("dog-unknown", "Dog Unknown", "Hunting & Fishing", earth,
    dog + "M6 16V21M13 16V21M3 5Q5 1 8 4Q10 6 6 8M6 10V10.2"),
  line("fishing-area", "Fishing Area", "Hunting & Fishing", water,
    "M2 10Q9 2 16 10L22 5V15L16 10Q9 18 2 10ZM7 9V10M2 20Q5 18 9 20T16 20T22 20"),
  line("fishing-hot-spot-facility", "Fishing Hot Spot Facility", "Hunting & Fishing", water,
    "M3 21V10L12 3L21 10V21ZM15 10V15Q15 20 9 17L8 14"),
  line("furbearer", "Furbearer", "Hunting & Fishing", earth,
    "M4 12L2 4L9 7H15L22 4L20 12L12 21ZM7 11L9 12M17 11L15 12M11 17H13"),
  line("hunting-area", "Hunting Area", "Hunting & Fishing", earth,
    "M19 12A7 7 0 1 1 5 12A7 7 0 1 1 19 12ZM12 2V8M12 16V22M2 12H8M16 12H22"),
  line("small-game", "Small Game", "Hunting & Fishing", earth,
    "M7 12Q2 1 7 3L12 10Q14 1 18 3L17 12C22 23 2 23 7 12ZM10 15H10.3M14 15H14.3"),
  line("tree-stand", "Tree Stand", "Hunting & Fishing", green,
    "M5 21V3M13 21V9M5 9H19V5H12M5 13H13M5 17H13"),
  line("treed-quarry", "Treed Quarry", "Hunting & Fishing", green,
    "M10 3L3 14H17ZM10 14V21M16 4L21 9M21 4L16 9"),
  line("upland-game", "Upland Game", "Hunting & Fishing", earth,
    "M2 9L10 12Q15 5 18 8L22 10L18 12Q16 19 9 16ZM12 17V21M7 10L4 5"),
  line("waterfowl", "Waterfowl", "Hunting & Fishing", water,
    "M3 12H13V7Q13 2 18 5L22 8H18V13Q16 18 9 17ZM3 21H21"),
  line("weed-bed", "Weed Bed", "Hunting & Fishing", green,
    "M12 21V4M12 14L5 7V4M12 17L20 10V6M4 21H20"),

  // Contacts
  line("contact-afro", "Contact, Afro", "Contacts", violet,
    face + "M5 13C0 12 2 6 5 6Q7 1 12 4Q18 1 19 6C23 5 23 13 19 13"),
  line("contact-alien", "Contact, Alien", "Contacts", violet,
    "M3 9C3 0 21 0 21 9Q21 16 12 22Q3 16 3 9ZM7 10L10 13M17 10L14 13"),
  line("contact-ball-cap", "Contact, Ball Cap", "Contacts", violet,
    face + "M5 10Q5 3 12 3Q19 3 19 10M4 10H22"),
  line("contact-big-ears", "Contact, Big Ears", "Contacts", violet,
    face + "M5 10Q12 1 19 10M5 10C0 5 0 17 5 16M19 10C24 5 24 17 19 16"),
  line("contact-biker", "Contact, Biker", "Contacts", violet,
    "M3 12A9 9 0 0 1 21 12L17 21H7ZM4 11H20M7 15H17"),
  line("contact-blonde", "Contact, Blonde", "Contacts", amber,
    face + "M3 20L5 9Q7 2 13 3Q20 3 21 20M6 11L14 6L18 10"),
  line("contact-bug", "Contact, Bug", "Contacts", violet,
    "M6 13A6 8 0 1 0 18 13A6 8 0 1 0 6 13ZM9 6L6 2M15 6L18 2M6 11H18M12 11V20M2 9L5 11M22 9L19 11M2 18L6 16M22 18L18 16"),
  line("contact-cat", "Contact, Cat", "Contacts", violet,
    "M4 13V4L9 8H15L20 4V13Q20 20 12 20T4 13M8 12V13M16 12V13M11 16H13"),
  line("contact-clown", "Contact, Clown", "Contacts", violet,
    "M6 9Q12 1 18 9Q24 7 20 15L17 14Q12 24 7 14L4 15Q0 7 6 9ZM14 12A2 2 0 1 1 10 12A2 2 0 1 1 14 12Z"),
  line("contact-dog", "Contact, Dog", "Contacts", violet,
    "M7 6H17L22 13L17 15V10M7 6L2 13L7 15V10M7 15Q12 24 17 15M10 14H14"),
  line("contact-dreadlocks", "Contact, Dreadlocks", "Contacts", violet,
    face + "M2 18V9Q4 1 12 3Q21 2 22 11V18M7 6L5 12M12 6L10 10M16 6L18 10"),
  line("contact-female1", "Contact, Female1", "Contacts", violet,
    face + "M3 19V10Q3 3 12 3T21 10V19M5 11Q11 11 14 5"),
  line("contact-female2", "Contact, Female2", "Contacts", violet,
    face + "M5 11Q6 4 12 7Q18 4 19 11L22 17M5 11L2 17M9 6Q12 0 15 6"),
  line("contact-female3", "Contact, Female3", "Contacts", violet,
    face + "M5 10Q10 0 17 6L20 11L17 18M6 10H17M6 16L2 20"),
  line("contact-glasses", "Contact, Glasses", "Contacts", violet,
    "M4 10Q4 3 12 3T20 10M3 10H10V15H4ZM14 10H21L20 15H14ZM10 12H14M7 18Q12 23 17 18"),
  line("contact-goatee", "Contact, Goatee", "Contacts", violet,
    face + "M5 12A7 8 0 0 1 19 12M9 19L12 22L15 19M10 16H14"),
  line("contact-kung-fu", "Contact, Kung-Fu", "Contacts", violet,
    "M15 5A3 3 0 1 1 9 5A3 3 0 1 1 15 5ZM12 9V14L5 21M12 14L21 10M4 7L7 12L17 6"),
  line("contact-panda", "Contact, Panda", "Contacts", violet,
    "M5 9C0 5 6 0 9 6H15C18 0 24 5 19 9C24 24 0 24 5 9ZM7 13L9 11M17 13L15 11M11 16H13"),
  line("contact-pig", "Contact, Pig", "Contacts", violet,
    "M5 10L3 4L10 7H14L21 4L19 10C24 24 0 24 5 10ZM8 12H16V17H8ZM12 14V15"),
  line("contact-pirate", "Contact, Pirate", "Contacts", violet,
    "M4 10L5 5Q12 1 19 5L20 10ZM5 10Q5 21 12 21Q19 21 19 10L12 15L10 11M8 13V14M18 6L22 4"),
  line("contact-ranger", "Contact, Ranger", "Contacts", violet,
    face + "M2 11H22M6 10L8 4L12 6L16 4L18 10"),
  line("contact-smiley", "Contact, Smiley", "Contacts", violet,
    "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM9 9V10M15 9V10M8 14Q12 19 16 14"),
  line("contact-spike", "Contact, Spike", "Contacts", violet,
    face + "M5 12L3 4L9 8L12 2L15 8L21 4L19 12"),
  line("contact-sumo", "Contact, Sumo", "Contacts", violet,
    "M9 4H15M12 4V7M6 10Q12 3 18 10L21 16Q12 24 3 16ZM8 13H9M15 13H16M10 17H14"),

  // Geocaching
  line("event-cache", "Event Cache", "Geocaching", earth,
    "M3 6H21V21H3ZM8 3V8M16 3V8M3 11H21M7 15H9M14 15H16"),
  line("geocache", "Geocache", "Geocaching", earth,
    "M4 7L12 3L20 7V17L12 21L4 17ZM4 7L12 11L20 7M12 11V21"),
  line("geocache-found", "Geocache Found", "Geocaching", green,
    "M4 7L12 3L20 7V13M4 7V17L10 20M4 7L12 11L20 7M12 17L15 20L22 13"),
  line("letterbox-cache", "Letterbox Cache", "Geocaching", earth,
    "M3 16V8A4 4 0 0 1 7 4H16Q21 4 21 10V16ZM11 16V8Q11 5 8 4M12 16V22M5 10H8M15 10H18"),
  line("locationless-reverse-cache", "Locationless (Reverse) Cache", "Geocaching", earth,
    "M12 3A8 8 0 1 1 4 11M12 3L7 2M12 3L9 7M10 11H15V16H10Z"),
  line("micro-cache", "Micro-Cache", "Geocaching", earth,
    "M7 5H17V9H7ZM8 9V19Q12 22 16 19V9M11 14H13"),
  line("multi-cache", "Multi-Cache", "Geocaching", earth,
    "M3 3H12V12H3ZM12 12H21V21H12ZM16 4H20V8M4 16V20H8"),
  line("puzzle-cache", "Puzzle Cache", "Geocaching", earth,
    "M3 9H9C5 1 19 1 15 9H21V21H15C18 14 6 14 9 21H3Z"),
  line("unknown-cache", "Unknown Cache", "Geocaching", earth,
    "M3 4H21V21H3ZM9 10C9 6 16 6 15 11L12 14M12 17V17.2"),
  line("virtual-cache", "Virtual cache", "Geocaching", earth,
    "M4 21V10A8 8 0 0 1 20 10V21L16 18L12 21L8 18ZM9 10V12M15 10V12"),
  line("webcam-cache", "Webcam Cache", "Geocaching", earth,
    "M19 10A7 7 0 1 1 5 10A7 7 0 1 1 19 10ZM15 10A3 3 0 1 1 9 10A3 3 0 1 1 15 10ZM7 21H17M12 17V21"),
];
