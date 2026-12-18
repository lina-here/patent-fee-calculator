// The page's one persistent live region (index.html #live-status): screen readers announce text set here. Only the
// text changes; the node is never recreated (a recreated live node is often not read).
const LIVE_ID = "live-status";

export function announce(text: string): void {
  const node = document.getElementById(LIVE_ID);
  if (node) node.textContent = text;
}

// Text now in the region: lets a caller see whether something else announced during a step.
export function announced(): string {
  return document.getElementById(LIVE_ID)?.textContent ?? "";
}
