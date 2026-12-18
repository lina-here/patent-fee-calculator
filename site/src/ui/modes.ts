import { isRose } from "./preview";
import { element } from "./results";
import { VERSION_TEXT, type Version } from "./version";

// The tool's three views, the same row on both pages: world map (map.html), Basic, Advanced (index.html).
export type Mode = "map" | Version;
const MODES: Mode[] = ["map", "simple", "advanced"];
const MODE_TEXT: Record<Mode, string> = { map: "World map", ...VERSION_TEXT };
const MODE_DESCRIPTION: Record<Mode, string> = {
  map: "Compare countries at a glance",
  simple: "Official fees of the offices listed, from their published fee schedules",
  advanced: "Personalize your situation, including eligible reductions and extra fees",
};

// links: views on the other page; the rest are toggle buttons calling pick.
export function modeRow(current: Mode, links: Partial<Record<Mode, string>>, pick?: (version: Version) => void): HTMLElement {
  return element("div", { className: "protection-options" }, MODES.map((mode) => {
    const href = links[mode];
    const id = `version-${mode}`;
    const textContent = MODE_TEXT[mode];
    const tab = href === undefined ? element("button", { type: "button", id, textContent }) : element("a", { href, id, textContent });
    if (isRose()) {
      tab.append(element("span", { className: "mode-description", textContent: MODE_DESCRIPTION[mode] }));
      tab.setAttribute("aria-label", MODE_TEXT[mode]);
      tab.setAttribute("aria-description", MODE_DESCRIPTION[mode]);
    }
    if (href === undefined) {
      tab.setAttribute("aria-pressed", String(mode === current));
      tab.addEventListener("click", () => {
        if (mode !== current && mode !== "map") pick?.(mode);
      });
    } else if (mode === current) tab.setAttribute("aria-current", "page");
    return tab;
  }));
}
