import { countryCode, countryOf } from "./regions";
import { geoEqualEarth, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { convert, ratesText } from "./engine/currency";
import { loadDataset } from "./engine/load";
import { bandOf, COST_PARTS, type CostPart, countryCost, type CountryCost } from "./engine/mapCosts";
import { standardFees } from "./engine/protection";
import type { Dataset, Scenario } from "./engine/types";
import { covered, unitaryOffice } from "./ui/choices";
import { barList, type BarPart, PART_TEXT } from "./ui/countryBars";
import { cannotJoin, chosenCountries, withCountry } from "./ui/mapChoice";
import { countryOfShape, ROUTE_TEXT, type RouteMap, routesOf } from "./ui/mapRoutes";
import { modeRow } from "./ui/modes";
import { listText } from "./ui/summary";
import { element, formatAmount } from "./ui/results";
import { type Comparison, decodeComparison, defaultScenario, encodeComparison, type FactDefinitions, RATE_BASE_CURRENCY, todayIso } from "./ui/state";
import { ADVANCED, simpleFees, type Version, versionOf } from "./ui/version";

// World map page: what one standard patent costs per country over the full term. Colour = official fees only, all of them or one layer; the visitor can add agent fees (known for
// every country, so comparable); agent fees are named beside them where a price is published. For looking only: countries are chosen in the calculator.

interface MapData extends RouteMap {
  areas: Record<string, string[]>;
  dots: Record<string, [number, number, number?]>;
  bands_eur: Record<Layer, number[]>; // thresholds per layer: the stages differ too much for one scale
}
type Layer = CostPart | "all";
const LAYERS: Layer[] = ["all", ...COST_PARTS];
const LAYER_TITLE: Record<Layer, string> = {
  all: "The cost of a patent", filing: "Filing fees", examination: "Search and examination fees",
  grant: "Grant and publication fees", renewal: "Renewal fees",
};
const UNITARY_TEXT = "The Unitary Patent is one patent filed at the European Patent Office, granted with unitary effect and renewed for the full term. It covers all the participating EU countries together.";
const CANNOT_JOIN = "Direct filing only: it cannot be added to your PCT calculation";
const NO_FEE = "No separate fee counted";
const ARIPO_AREA = "National fees are not in the calculator yet: the cost shown is an ARIPO patent kept in this country.";
const OAPI_AREA = "No national patents here: one OAPI patent covers all its member countries.";
const WIDTH = 960; // format: drawing units, scaled to the page by the viewBox
const DOT_RADIUS = 5; // format
const PATH_DIGITS = 1;
const TIP_GAP = 10; // format: pixels between the pointer and the card
const SVG_NS = "http://www.w3.org/2000/svg"; // format
const CREDIT = "Map: Natural Earth (public domain), via world-atlas (ISC licence). Boundaries and names do not imply any official endorsement.";

const svg = (tag: string, attributes: Record<string, string | number>): SVGElement => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};
async function json<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`could not load ${path}: status ${response.status}`);
  return (await response.json()) as T;
}
const countryName = (code: string): string => countryOf(code) ?? code;

async function startMap(root: HTMLElement): Promise<void> {
  const [loaded, facts, map, topology] = await Promise.all([
    loadDataset("data"), json<FactDefinitions>("data/facts.json"), json<MapData>("data/map.json"),
    json<Topology<{ countries: GeometryCollection<{ name: string }> }>>("geo/countries-110m.json"), // format
  ]);
  const data: Dataset = loaded.settings.applicant_discounts ? simpleFees(loaded) : standardFees(loaded); // as the Basic version
  const today = todayIso();
  const codes = data.offices.filter((office) => map.areas[office.code] && covered(office)).map((office) => office.code);

  const shapeCountry = countryOfShape(map);
  const routes = routesOf(map, data);
  const routeLine = (country: string | undefined, shownAs: string | undefined, known: boolean) => {
    const others = (country ? routes.get(country) ?? [] : []).filter((route) => route !== shownAs);
    if (others.length === 0) return [];
    const ways = listText(others.map((route) => ROUTE_TEXT[route]));
    return [element("span", { className: "tip-route", textContent: known ? `Also reachable through ${ways}.` : `Can be reached through ${ways}.` })];
  };
  const unitary = unitaryOffice(data);
  const unitaryCode = unitary && covered(unitary) ? unitary.code : undefined; // bars and table only: the map shows countries
  const listed = unitaryCode ? [...codes, unitaryCode] : codes;
  const nameOf = (code: string) => (code === unitaryCode ? "Unitary Patent (European Patent Office)" : countryName(code));

  // The address holds the calculator's scenarios (hash), so choices and currency survive a look at the map, and the layer (query).
  const read = decodeComparison(location.hash, facts, loaded.settings);
  const blank = defaultScenario(loaded, facts, today);
  const comparison: Comparison = typeof read === "string" ? { active: 0, scenarios: [blank] } : read;
  const active = () => comparison.scenarios[comparison.active];
  const currencies = [RATE_BASE_CURRENCY, ...Object.keys(data.rates?.per_eur ?? {})].sort();
  if (!currencies.includes(active().display_currency)) active().display_currency = RATE_BASE_CURRENCY;
  let currency = active().display_currency;
  let layer: Layer = LAYERS.find((name) => name === new URLSearchParams(location.search).get("layer")) ?? "all";
  let withAgents = new URLSearchParams(location.search).get("agents") === "1"; // off unless asked
  const chosen = chosenCountries(active(), loaded);
  // The map's currency goes with the link as the visitor's pick, so the calculator shows the map's figure.
  const picked = (scenario: Scenario): Scenario => {
    const { display_currency_auto: _, ...rest } = scenario;
    return { ...rest, display_currency: currency };
  };
  const calculatorLink = (scenario = active()) =>
    `./${encodeComparison({ ...comparison, scenarios: comparison.scenarios.map((s, index) => (index === comparison.active ? picked(scenario) : s)) })}`;
  const inVersion = (version: Version) => {
    const { version: _, ...rest } = active();
    return calculatorLink(version === ADVANCED ? { ...rest, version: ADVANCED } : rest);
  };

  let costs = new Map<string, CountryCost>();
  const price = () => {
    costs = new Map(listed.flatMap((code) => {
      const cost = countryCost(code, withCountry({ ...blank, display_currency: currency }, code, data), data, today);
      return cost ? [[code, cost] as const] : [];
    }));
  };
  const amount = (value: number) => formatAmount(Math.round(value), currency);
  const officialOf = (cost: CountryCost) => (layer === "all" ? cost.official : cost.parts[layer]); // in the layer shown
  const agentsShown = () => withAgents && layer === "all"; // agent prices are not split by these stages
  const shownOf = (cost: CountryCost) => officialOf(cost) + (agentsShown() ? (cost.agent ?? 0) : 0); // what the colour shows
  const agentText = (cost: CountryCost) => (cost.agent !== null ? `about ${amount(cost.agent)}`
    : cost.agentDetail?.total ? `from ${amount(cost.agentDetail.total.low)}` : "no published price found");

  // --- Map
  const world = feature(topology, topology.objects.countries) as FeatureCollection<Geometry, { name: string }>;
  const projection = geoEqualEarth();
  const shown = { ...world, features: world.features.filter((shape) => shape.properties.name !== "Antarctica") };
  projection.fitWidth(WIDTH, shown);
  const path = geoPath(projection).digits(PATH_DIGITS);
  const officeOfArea = new Map(Object.entries(map.areas).flatMap(([code, ids]) => ids.map((id) => [id, code] as const)));
  const drawing = svg("svg", { viewBox: `0 0 ${WIDTH} ${Math.ceil(path.bounds(shown)[1][1])}`, class: "cost-map", "aria-hidden": "true" });
  const marks: [string, SVGElement][] = [];
  const tip = element("div", { className: "map-tip", hidden: true });
  let pinned = false; // by a click or tap: stays, and its link can be followed
  const hide = () => {
    tip.hidden = true;
    pinned = false;
  };
  const place = (event: MouseEvent, children: HTMLElement[]) => {
    tip.replaceChildren(...children);
    tip.classList.toggle("pinned", pinned);
    tip.hidden = false;
    const box = frame.getBoundingClientRect();
    tip.style.left = `${Math.max(0, Math.min(event.clientX - box.left, box.width - tip.offsetWidth))}px`;
    const above = event.clientY - box.top - tip.offsetHeight - TIP_GAP;
    tip.style.top = `${above >= 0 ? above : event.clientY - box.top + TIP_GAP}px`;
  };
  const line = (textContent: string) => element("span", { textContent });
  const calculateText = (code: string) => (chosen.has(code) ? "Open your calculation" : chosen.size > 0 ? "Add to your calculation" : "Calculate for this country");
  const calculateHref = (code: string) => calculatorLink(chosen.has(code) ? active() : withCountry(active(), code, loaded));
  // country: the place pointed at (ISO alpha-2), when known; an ARIPO or OAPI area is named by it, not by the office.
  const card = (name: string, code?: string, country?: string): HTMLElement[] => {
    const cost = code ? costs.get(code) : undefined;
    const place = country ? countryOf(country) ?? name : name;
    if (!code || !cost) return [element("strong", { textContent: place }), line("Not on this map yet"), ...routeLine(country, undefined, false)];
    const regionalArea = code === "AP" || code === "OA";
    return [
      element("strong", { textContent: regionalArea ? place : countryName(code) }),
      ...(code === "AP" ? [line(ARIPO_AREA)] : code === "OA" ? [line(OAPI_AREA)] : []),
      ...(layer === "all" ? [] : [line(`${LAYER_TITLE[layer]}: ${officialOf(cost) > 0 ? amount(officialOf(cost)) : NO_FEE.toLowerCase()}`)]),
      line(`${layer === "all" ? "Official fees" : "All official fees"}: ${amount(cost.official)}`),
      ...(layer === "all" ? COST_PARTS.filter((part) => cost.parts[part] > 0).map((part) => element("span", { className: "tip-part", textContent: `${PART_TEXT[part]}: ${amount(cost.parts[part])}` })) : []),
      ...(agentsShown() ? [line(`Agent fees: ${agentText(cost)}`), ...(cost.agent !== null ? [line(`Together: about ${amount(shownOf(cost))}`)] : [])] : []),
      ...routeLine(country, code, true),
      ...(!pinned ? [] : cannotJoin(active(), code, loaded) ? [line(CANNOT_JOIN)] : [element("a", { href: calculateHref(code), textContent: calculateText(code) })]),
    ];
  };
  const listen = (mark: SVGElement, name: string, code?: string, country?: string) => {
    mark.addEventListener("pointermove", (event) => {
      if (!pinned && event.pointerType !== "touch") place(event, card(name, code, country));
    });
    mark.addEventListener("pointerleave", () => {
      if (!pinned) tip.hidden = true;
    });
    mark.addEventListener("click", (event) => {
      event.stopPropagation();
      pinned = true;
      place(event, card(name, code, country));
    });
  };
  for (const shape of shown.features) {
    const code = officeOfArea.get(String(shape.id));
    const known = code !== undefined && codes.includes(code) ? code : undefined;
    const country = shapeCountry.get(String(shape.id));
    const mark = svg("path", { d: path(shape) ?? "", class: known ? "area" : "area area-none", ...(known ? { "data-office": known } : {}), ...(country ? { "data-country": country } : {}) });
    listen(mark, code ? countryName(code) : shape.properties.name, known, country);
    if (known) marks.push([known, mark]);
    drawing.append(mark);
  }
  for (const [code, [longitude, latitude, radius = DOT_RADIUS]] of Object.entries(map.dots)) {
    const at = projection([longitude, latitude]);
    if (!at || !codes.includes(code)) continue;
    const mark = svg("circle", { cx: at[0].toFixed(PATH_DIGITS), cy: at[1].toFixed(PATH_DIGITS), r: radius, class: "area area-dot", "data-office": code });
    listen(mark, "", code, countryCode(code));
    marks.push([code, mark]);
    drawing.append(mark);
  }
  const frame = element("div", { className: "map-frame" });
  frame.append(drawing, tip);
  document.addEventListener("click", (event) => {
    if (!tip.contains(event.target as Node)) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });

  // --- Controls and panels
  const currencySelect = element("select", { id: "map-currency" }, currencies.map((code) => element("option", { value: code, textContent: code, selected: code === currency })));
  const agents = element("input", { type: "checkbox", id: "map-agents", checked: withAgents });
  const agentsField = element("div", { className: "field field-check" }, [agents, element("label", { htmlFor: "map-agents", textContent: "Add agent fees (estimate)" })]);
  const agentsNote = element("p", { className: "hint", id: "map-agents-note" });
  agentsNote.setAttribute("role", "status");
  const bars = element("details", { className: "map-figures map-bars" });
  const figures = element("details", { className: "map-figures" });

  const mapTitle = element("h2", {});
  const layerGroup = element("fieldset", { className: "layer-choice" }, [
    element("legend", { textContent: "Show" }),
    ...LAYERS.map((name) => {
      const input = element("input", { type: "radio", name: "layer", value: name, checked: name === layer });
      input.addEventListener("change", () => {
        layer = name;
        draw();
      });
      return element("label", {}, [input, name === "all" ? "All official fees" : PART_TEXT[name]]);
    }),
  ]);
  const legend = element("ul", { className: "map-legend" });
  function drawLegend(): void {
    const limits = map.bands_eur[layer].map((limit) => formatAmount(limit, RATE_BASE_CURRENCY));
    const bandText = [`Under ${limits[0]}`, ...limits.map((limit, index) => (index + 1 < limits.length ? `${limit} to ${limits[index + 1]}` : `${limit} or more`))];
    const entry = (band: string, text: string) => {
      const swatch = element("span", { className: "swatch" });
      swatch.dataset.band = band;
      return element("li", {}, [swatch, text]);
    };
    legend.replaceChildren(
      ...(codes.some((code) => costs.has(code) && officialOf(costs.get(code)!) === 0) ? [entry("zero", NO_FEE)] : []),
      ...bandText.map((text, band) => entry(String(band), text)),
      element("li", {}, [element("span", { className: "swatch swatch-none" }), "Not on this map yet"]),
      ...(codes.some((code) => chosen.has(code)) ? [element("li", {}, [element("span", { className: "swatch swatch-chosen" }), "Outlined: in your calculation"])] : []),
    );
  }

  const ordered = () => listed.flatMap((code) => costs.get(code) ?? []).sort((a, b) => shownOf(b) - shownOf(a) || b.official - a.official);

  // All countries on one scale, for the layer shown.
  function drawBars(): void {
    const parts: BarPart[] = layer !== "all" ? [layer] : agentsShown() ? [...COST_PARTS, "agent"] : COST_PARTS;
    const rows = ordered().map((cost) => ({
      code: cost.office, heading: nameOf(cost.office), figure: shownOf(cost),
      parts: { ...cost.parts, ...(agentsShown() && cost.agent !== null ? { agent: cost.agent } : {}) },
      ...(officialOf(cost) === 0 ? { note: `${NO_FEE} at this stage.` } : agentsShown() && cost.agent === null ? { note: "Official fees only." } : {}),
    }));
    bars.replaceChildren(
      element("summary", { textContent: "Compare all countries in a bar chart" }),
      element("p", { className: "hint", textContent: "European countries show a national patent, filed at the country's own office." + (unitaryCode ? ` ${UNITARY_TEXT}` : "") }),
      ...barList(rows, parts, amount),
    );
  }

  // Every figure as text: countries too small to tap, and visitors who cannot use the drawing. Order follows the layer.
  function drawTable(): void {
    const list = ordered();
    const header = ["Country", ...COST_PARTS.map((part) => PART_TEXT[part]), "Official fees", ...(agentsShown() ? ["Agent fees", "Together"] : [])];
    const table = element("table", { className: "cost-table" }, [
      element("caption", { className: "visually-hidden", textContent: "Fees by country" }),
      element("thead", {}, [element("tr", {}, header.map((textContent) => element("th", { scope: "col", textContent })))]),
      element("tbody", {}, list.map((cost) => {
        const link = cannotJoin(active(), cost.office, loaded) ? element("span", { textContent: nameOf(cost.office), title: CANNOT_JOIN })
          : element("a", { href: calculateHref(cost.office), textContent: nameOf(cost.office), title: calculateText(cost.office) });
        const row = element("tr", {}, [
          element("th", { scope: "row" }, [link]),
          ...[...COST_PARTS.map((part) => amount(cost.parts[part])), amount(cost.official), ...(agentsShown() ? [agentText(cost), cost.agent === null ? "Official fees only" : amount(shownOf(cost))] : [])].map((textContent) => element("td", { textContent })),
        ]);
        row.dataset.office = cost.office;
        return row;
      })),
    ]);
    const scroll = element("div", { className: "table-scroll", tabIndex: 0 }, [table]);
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "Fees by country");
    figures.replaceChildren(
      element("summary", { textContent: "All figures as a table" }),
      element("p", { className: "hint", textContent: "Follow a country to calculate its fees." + (unitaryCode ? ` ${UNITARY_TEXT}` : "") }), scroll,
    );
  }

  function draw(): void {
    mapTitle.textContent = agentsShown() ? "The cost of a patent, agent fees included" : LAYER_TITLE[layer];
    agentsField.hidden = layer !== "all";
    const priced = codes.filter((code) => costs.get(code)?.agent != null).map(countryName);
    agentsNote.textContent = agentsShown()
      ? `Agent fees are added for ${new Intl.ListFormat("en").format(priced)}. The other countries show official fees only: no full price range is published.` : "";
    hide();
    drawLegend();
    for (const [code, mark] of marks) {
      const cost = costs.get(code);
      const euros = cost ? convert(shownOf(cost), currency, RATE_BASE_CURRENCY, data.rates) : null;
      if (euros !== null) mark.setAttribute("data-band", euros === 0 ? "zero" : String(bandOf(euros, map.bands_eur[layer])));
      mark.classList.toggle("chosen", chosen.has(code));
    }
    drawBars();
    drawTable();
    const hint = element("p", { className: "hint", id: "version-hint", textContent: "Official fees, country by country." });
    const tabs = element("div", { className: "version-choice" }, [modeRow("map", { map: calculatorLink().replace("./", "map.html"), simple: inVersion("simple"), advanced: inVersion(ADVANCED) }), hint]);
    document.getElementById("map-tabs")?.replaceChildren(tabs);
    const query = layer !== "all" ? `?layer=${layer}` : withAgents ? "?agents=1" : "";
    history.replaceState(null, "", `${location.pathname}${query}${encodeComparison(comparison)}`);
  }
  agents.addEventListener("change", () => {
    withAgents = agents.checked;
    draw();
  });
  currencySelect.addEventListener("change", () => {
    currency = currencySelect.value;
    active().display_currency = currency;
    price();
    draw();
  });
  // ARIPO members with fees of their own here are drawn with their national patent
  const ownPatent = (data.offices.find((office) => office.code === "AP")?.member_states ?? []).filter((code) => codes.includes(code));
  const notes = [
    `One patent filed directly at each country's own office, with one claim, kept for ${data.settings.patent_term_years} years. Standard fees at today's amounts: no reductions, late fees or translations.`,
    ...(codes.includes("OA") ? ["One OAPI patent covers all its member countries in Africa, so the total is for all of them together."] : []),
    ...(codes.includes("AP") ? [`In the countries of ARIPO, the African regional office, the cost is an ARIPO patent kept in that one country. ${listText(ownPatent.map((code) => countryOf(code) ?? code))} show their own national patent.`] : []),
    "Pointing at a country also tells you when a regional office reaches it: the European Patent Office, the Eurasian Patent Office or ARIPO. Choose that office in the calculator to price the regional route.",
    "Each European country in colour shows a national patent, filed and renewed at that country's own office. Not every office examines it fully: some, such as the Netherlands and Lithuania, grant it without checking that the invention is new. Montenegro is not included yet. A European patent from the European Patent Office is a separate route: choose that office in the calculator to price it. The Unitary Patent is in the bar chart and the table, as it covers several countries at once.",
    "Agent fees are left out unless you add them. They are the middle of the prices that law firms publish. Few firms publish prices, so these amounts are not accurate: use them as a rough guide only. They cover the work listed under each country, with one office action, and leave out writing the application, because you pay for it once.",
    "Colours show official fees only, so every country is compared on the same basis. If you add agent fees, countries with a published price look dearer than those without one. Each kind of fee has its own colour scale.",
    "Some offices charge one fee for several stages, or nothing at a stage. Those countries are pale yellow when you show that stage alone.",
    ...(data.rates ? [`Converted at ${ratesText(data, data.rates.date, codes.flatMap((code) => (data.files[code]?.fees ?? []).map((fee) => fee.versions[0].currency)))}.`] : []),
    CREDIT,
  ];
  price();
  root.replaceChildren(
    element("div", { className: "map-controls" }, [
      element("div", { className: "field" }, [element("label", { htmlFor: "map-currency", textContent: "Show amounts in" }), currencySelect]),
      agentsField,
    ]),
    element("section", { className: "map-card" }, [mapTitle, layerGroup, agentsNote, frame, legend, bars, figures]),
    element("section", { className: "map-notes" }, [element("h2", { textContent: "How this is worked out" }), element("ul", {}, notes.map((text) => element("li", { textContent: text })))]),
  );
  draw();
  root.dataset.ready = "true";
}

const root = document.getElementById("cost-map");
if (root) {
  startMap(root).catch(() => root.replaceChildren(element("p", { textContent: "The fee data could not be loaded. Reload the page to try again." })));
}
