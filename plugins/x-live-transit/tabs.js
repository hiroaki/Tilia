export function mountTabs(container, labels, current, change, leaveRoutes) {
  const root = document.createElement("div");
  const tabs = document.createElement("div");
  tabs.setAttribute("role", "tablist");
  tabs.className = "transit-tabs";
  tabs.setAttribute("aria-label", labels.join(" / "));
  container.classList.add("transit-panel");
  root.className = "transit-tab-layout";
  const bar = document.createElement("div");
  bar.className = "transit-bar";
  const actions = document.createElement("div");
  actions.className = "transit-actions";
  bar.append(tabs,actions);
  const panels = labels.map(() => document.createElement("section"));
  const prefix = "transit-" + crypto.getRandomValues(new Uint32Array(2)).join("-");
  const buttons = labels.map((label, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = prefix + "-tab-" + index;
    button.textContent = label;
    const panel = panels[index];
    panel.id = prefix + "-panel-" + index;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    button.setAttribute("role", "tab");
    button.onclick = () => select(index);
    button.onkeydown = event => {
      const destination = {ArrowLeft: 1-index, ArrowRight: 1-index, Home: 0, End: 1}[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      select(destination);
      buttons[destination].focus();
    };
    tabs.append(button);
    return button;
  });
  function select(index) {
    if (index && !panels[0].hidden && root.isConnected) leaveRoutes?.();
    buttons.forEach((button, i) => {
      button.setAttribute("aria-selected", String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    actions.hidden = index !== 0;
    change(index);
  }
  root.append(bar, ...panels);
  select(current);
  container.append(root);
  return { panels, select, actions };
}
