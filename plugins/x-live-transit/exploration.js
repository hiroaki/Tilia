// One generation of static data. All references here are keys, never map
// layers, vehicle snapshots, DOM nodes or GTFS records.
function empty() {
  // Append-only display indices, shared by snapshots of the same comparison
  // (including narrow and restore). A new exploration starts its own set.
  return {pointIndices:new Map(), origin:null, paths:[], focus:null, point:null, visit:null, expanded:false,
    single:false, position:null, detail:null};
}

export function initialExploration() {
  return {current:empty(), history:[]};
}

function push({current, history}) {
  return current.origin || current.point ? [...history.slice(-49), current] : [];
}

export function startComparison(state, origin, paths, focus = null) {
  const {current} = state;
  if (focus !== null && !paths.includes(focus)) throw new Error("Focus outside comparison");
  const same = current.origin?.kind === origin.kind && current.origin.id === origin.id;
  if (same && !current.single) return state;
  const setting = origin.kind === "route" && current.origin?.kind === "route" && !current.point;
  return {
    history: setting ? state.history : push(state),
    current: {...empty(), origin, paths, focus, point:origin.kind === "stop" ? origin.id : null,
      expanded:origin.kind !== "stop" && paths.length === 1},
  };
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
