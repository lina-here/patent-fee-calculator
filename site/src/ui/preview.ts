// Default layout = rose (body class in index.html); ?view=standard shows the earlier one. In the URL query, so saved
// scenarios (hash) work with either.
export function isRose(): boolean {
  return typeof document !== "undefined" && document.body.classList.contains("rose");
}

export function startPreview(): void {
  if (new URLSearchParams(location.search).get("view") === "standard") document.body.classList.remove("rose");
}

// Preserve open groups during live recalculation. Keep warnings and the actual totals in view.
// No included/excluded lists on screen (print and CSV have them): Advanced names the costs left out in one line under the
// itemized fees. Basic: no reductions either. The later-years note goes under Calculation details.
export function simplifyResults(section: HTMLElement, isOpen: (panel: string) => boolean, basic: boolean, leftOut: string): void {
  section.querySelectorAll(basic ? ".fee-reductions, .included-costs" : ".included-costs").forEach((node) => node.remove());
  const later = section.querySelector(".later-years");
  if (later) section.querySelector(".scenario-details")?.append(later);
  const panel = (key: string, label: string, nodes: Element[]) => {
    if (!nodes.length) return;
    const details = document.createElement("details");
    details.dataset.panel = key;
    details.open = isOpen(key);
    const summary = document.createElement("summary");
    summary.textContent = label;
    nodes[0].before(details);
    details.append(summary, ...nodes);
  };
  panel("reductions", "Fee reductions", [...section.querySelectorAll(".fee-reductions")]);
  panel("fees", "Itemized fees and sources", [...section.querySelectorAll(".office-results")]);
  if (!basic) {
    const note = document.createElement("p");
    note.className = "hint left-out";
    note.textContent = leftOut;
    section.append(note);
  }
  const actions = section.querySelector(".export-actions");
  if (actions) section.append(actions);
}
