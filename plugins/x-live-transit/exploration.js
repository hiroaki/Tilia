// One generation of static data. All references here are keys, never map
// layers, vehicle snapshots, DOM nodes or GTFS records.
function empty() {
  // Append-only display indices, shared by snapshots of the same comparison
  // (including narrow and restore). A new exploration starts its own set.
  return {pointIndices:new Map(), origin:null, role:null, paths:[], focus:null, point:null, visit:null, expanded:false,
    single:false, position:null, detail:null};
}

export function initialExploration() {
  return {current:empty(), history:[]};
}

function push({current, history}) {
  return current.origin || current.point ? [...history.slice(-49), current] : [];
}

export function isOpenDeparture(current, id) {
  return current.origin?.kind === "stop" && current.origin.id === id &&
    current.role === "departure" && !current.single;
}

export function startComparison(state, origin, paths = origin.departures, focus = null) {
  const {current} = state;
  if (focus !== null && !paths.includes(focus)) throw new Error("Focus outside comparison");
  const stop = origin.kind === "stop";
  const same = stop ? isOpenDeparture(current,origin.id) :
    current.origin?.kind === origin.kind && current.origin.id === origin.id && !current.single;
  if (same) return state;
  // A new search, even at the same stop, owns a separate pair of snapshots.
  if (stop) origin = {...origin, departures:paths, arrivals:origin.arrivals ?? []};
  const setting = origin.kind === "route" && current.origin?.kind === "route" && !current.point;
  return {
    history: setting ? state.history : push(state),
    current: {...empty(), origin, role:stop ? "departure" : null, paths, focus, point:stop ? origin.id : null,
      expanded:!stop && paths.length === 1},
  };
}

export function stopPaths(origin, role = "departure") {
  if (role === "departure") return origin.departures;
  if (role === "terminal") return origin.arrivals;
  throw new Error("Unknown stop role");
}

// Call after capturing the reading position. Only a switch and an intervening
// narrowing can reach the other side without starting a different exploration.
export function switchRole(state, role) {
  const {current, history} = state;
  const {origin, pointIndices} = current;
  if (origin?.kind !== "stop" || role === current.role) return state;
  const paths = stopPaths(origin,role);
  const previous = history.at(-1);
  if (previous?.origin === origin && previous.role === role) return restore(state);
  const other = history.at(-2);
  if (current.single && previous?.origin === origin && other?.origin === origin && other.role === role) {
    return {history:push(state), current:other};
  }
  return {history:push(state), current:{...empty(), origin, pointIndices, role, paths, point:origin.id}};
}

export function boardingVisit(current, choice) {
  if (current.role !== "departure" || !choice?.stop) return null;
  return choice.visitIndex < choice.stops.length-1 ? choice.visitIndex : null;
}

export function selectStop(state, point, visit, toggle = true) {
  const {current} = state;
  const clear = toggle && current.point === point && current.visit === visit;
  return {...state, history:current.origin || current.point ? state.history : [],
    current:{...current, point:clear ? null : point, visit:clear ? null : visit,
      expanded:current.expanded || visit !== null}};
}

export function focusChoice(state, key, expanded, point, visit) {
  const {current} = state;
  if (!current.paths.includes(key)) throw new Error("Unknown path");
  const detail = current.focus === key ? current.detail : null;
  return {...state, current:{...current, focus:key, expanded, point, visit, detail}};
}

export function narrow(state, key, point, visit) {
  if (state.current.paths.length === 1 && state.current.paths[0] === key) return state;
  const {current} = focusChoice(state, key, true, point, visit);
  return {history:push(state), current:{...current, single:true, paths:[key], position:null, detail:null}};
}

export function clear(state) {
  if (!state.current.origin && !state.current.point) return state;
  return {current:empty(), history:push(state)};
}

export function restore(state) {
  if (!state.history.length) return state;
  return {current:state.history.at(-1), history:state.history.slice(0,-1)};
}

export function rememberPosition(state, position) {
  const {current} = state;
  return {...state, current:{...current, position, detail:current.expanded ? position : current.detail}};
}
