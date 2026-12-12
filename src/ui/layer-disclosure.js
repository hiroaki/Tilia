import { listen, node } from "./scoped-dom.js";

export function mountLayerDisclosure(parent, scope, toggle, report) {
  const button = node(parent, "button", "tilia-control-button tilia-layer-disclosure");
  button.type = "button";
  listen(scope, button, "click", toggle, report);
  return { button, project(content, expanded) {
    if (!expanded && content.contains(content.ownerDocument.activeElement)) button.focus();
    button.setAttribute("aria-expanded", String(expanded));
    content.hidden = !expanded;
  } };
}
