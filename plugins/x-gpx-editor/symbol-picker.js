import { symbolCategories, symbols } from "../../src/gpx/symbols/catalog.js";
import { paintSymbolArtwork } from "../../src/gpx/symbols/mask.js";
import { listen, node } from "../../src/ui/scoped-dom.js";
import { createButton } from "../../src/map/controls.js";

let nextId = 0;

function place(picker, trigger, dialog) {
  const view = trigger.ownerDocument.defaultView;
  const viewport = view.visualViewport;
  const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? view.innerWidth, height = viewport?.height ?? view.innerHeight;
  const target = trigger.getBoundingClientRect();
  // Leave the row number visible alongside a directly edited symbol.
  const bounds = (dialog ?? trigger.closest("tr"))?.getBoundingClientRect() ?? target;
  const w = Math.min(392, width - 16);
  const right = bounds.right + 12, before = bounds.left - w - 12;
  const side = before >= left + 8 || right + w <= left + width - 8;
  const above = target.top - top, below = top + height - target.bottom;
  const room = Math.max(above, below) - 14;
  const limit = side || room < 230 ? height - 16 : Math.min(height - 16, room);
  picker.style.width = w + "px";
  picker.style.maxHeight = limit + "px";
  const h = picker.offsetHeight;
  const x = side ? (before >= left + 8 ? before : right) : left + (width - w) / 2;
  const y = side ? target.top - h / 2 : above > below ? target.top - h - 6 : target.bottom + 6;
  picker.style.left = x + "px";
  picker.style.top = Math.max(top + 8, Math.min(y, top + height - h - 8)) + "px";
}

// The popup is a child of the current row or dialog scope. Its temporary
// value never enters the editor draft until the owner accepts the result.
export function openSymbolPicker({ trigger, owner, bindPreview, value, accept, report, dialog, onClose }) {
  const document = trigger.ownerDocument;
  const scope = owner.child({ label: "symbol-picker" });
  const picker = node(dialog ?? document.body, "div", "tilia-symbol-picker");
  picker.id = `tilia-symbol-picker-${++nextId}`;
  picker.popover = "auto";
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Choose symbol");
  const close = (restore = false) => {
    if (!scope.alive) return;
    void scope.dispose().catch(report);
    if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
  };
  scope.signal.addEventListener("abort", () => {
    picker.remove();
    if (trigger.getAttribute("aria-controls") === picker.id) {
      trigger.removeAttribute("aria-controls");
      trigger.setAttribute("aria-expanded", "false");
      onClose?.();
    }
  }, { once: true });
  const bar = node(picker, "div", "tilia-symbol-bar");
  node(bar, "strong", "", "Symbol");
  const current = node(bar, "span", "tilia-editor-symbol");
  const name = node(bar, "span", "tilia-symbol-current");
  const dismiss = createButton("×");
  dismiss.setAttribute("aria-label", "Close symbols");
  bar.append(dismiss);
  const filters = node(picker, "div", "tilia-symbol-filters");
  const search = node(filters, "input", "tilia-symbol-search");
  search.type = "search";
  search.placeholder = "Search symbols";
  search.setAttribute("aria-label", "Search symbols");
  const category = node(filters, "select", "");
  category.setAttribute("aria-label", "Symbol category");
  node(category, "option", "", "All categories").value = "";
  for (const group of symbolCategories) {
    node(category, "option", "", group).disabled = !symbols.some(item => item.category === group);
  }
  const results = node(picker, "div", "tilia-symbol-results");
  results.setAttribute("role", "group");
  results.setAttribute("aria-label", "Symbols");
  results.tabIndex = -1;
  const options = symbols.map(symbol => {
    const button = createButton("");
    button.tabIndex = -1;
    const icon = node(button, "span", "tilia-editor-symbol");
    node(button, "span", "", symbol.name);
    results.append(button);
    listen(scope, button, "click", () => choose(symbol.name), report);
    return { symbol, button, icon };
  });
  const empty = node(results, "p", "", "No matching symbols");
  const actions = node(picker, "div", "tilia-symbol-actions");
  const count = node(actions, "small", "");
  count.setAttribute("role", "status");
  // A single-line input strips embedded line breaks on assignment. Keep the
  // imported value until an input event or an explicit choice replaces it.
  let draft = value;
  const raw = dialog ? null : node(actions, "input", "");
  if (raw) {
    raw.value = value;
    raw.setAttribute("aria-label", "Symbol value");
    raw.placeholder = "Custom symbol";
  }
  const clear = createButton("Clear");
  actions.append(clear);
  function commit(next) {
    close(true);
    if (owner.alive && next !== value) accept(next);
  }
  function choose(next) {
    if (!raw) return commit(next);
    draft = next;
    raw.value = next;
    refresh();
  }
  // One Tab stop for the whole grid. Arrows move between its two columns.
  let tabStop;
  function setTabStop(button) {
    if (tabStop) tabStop.tabIndex = -1;
    tabStop = button;
    if (tabStop) tabStop.tabIndex = 0;
  }
  listen(scope, results, "focusin", event => {
    if (event.target.matches("button")) setTabStop(event.target);
  }, report);
  let previousResolver;
  const refresh = bindPreview(scope, resolve => {
    const selected = resolve(draft);
    name.textContent = draft.trim() || "Not set";
    paintSymbolArtwork(current, selected);
    for (const { symbol, button, icon } of options) {
      button.setAttribute("aria-pressed", String(symbol.id === selected.id));
      if (resolve !== previousResolver) paintSymbolArtwork(icon, resolve(symbol.name));
    }
    previousResolver = resolve;
  });
  function filter() {
    const query = search.value.trim().toLowerCase();
    const group = category.value;
    let matches = 0;
    for (const { symbol, button } of options) {
      button.hidden = (group !== "" && symbol.category !== group) ||
        !symbol.name.toLowerCase().includes(query);
      if (!button.hidden) matches++;
    }
    setTabStop(results.querySelector("button:not([hidden])"));
    empty.hidden = matches > 0;
    count.textContent = `${matches} / ${symbols.length}`;
    results.scrollTop = 0;
  }
  if (raw) {
    const apply = createButton("Apply", "tilia-symbol-apply");
    actions.append(apply);
    listen(scope, raw, "input", () => {
      draft = raw.value;
      refresh();
    }, report);
    listen(scope, apply, "click", () => commit(draft), report);
  }
  listen(scope, dismiss, "click", () => close(true), report);
  listen(scope, clear, "click", () => choose(""), report);
  listen(scope, search, "input", filter, report);
  listen(scope, category, "change", filter, report);
  listen(scope, picker, "keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.target === category) return;
    const visible = options.filter(item => !item.button.hidden);
    const index = visible.findIndex(item => item.button === event.target);
    if (event.key === "Enter" && (event.target === search || event.target === raw)) {
      event.preventDefault();
      if (event.target === raw) commit(draft);
      else visible[0]?.button.click();
      return;
    }
    const delta = { ArrowDown: 2, ArrowUp: -2, ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (delta && (index >= 0 || (event.target === search && delta === 2))) {
      event.preventDefault();
      visible[index < 0 ? 0 : Math.max(0, Math.min(index + delta, visible.length - 1))]?.button.focus();
    }
  }, report);
  listen(scope, picker, "toggle", event => {
    if (event.newState === "closed") close();
  }, report);
  const position = () => place(picker, trigger, dialog);
  const view = document.defaultView;
  listen(scope, view, "resize", position, report);
  if (view.visualViewport) {
    listen(scope, view.visualViewport, "resize", position, report);
    listen(scope, view.visualViewport, "scroll", position, report);
  }
  refresh();
  filter();
  trigger.setAttribute("aria-expanded", "true");
  trigger.setAttribute("aria-controls", picker.id);
  picker.showPopover({ source: trigger });
  // Keep the search field and actions stationary as the result count changes.
  picker.style.height = picker.offsetHeight + "px";
  position();
  const selected = results.querySelector('[aria-pressed="true"]');
  if (selected) {
    setTabStop(selected);
    selected.scrollIntoView({ block: "nearest" });
  }
  search.focus({ preventScroll: true });
  return close;
}
