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
import { covered, EP_CODE, unitaryOffice } from "./ui/choices";
import { barList, type BarPart, PART_TEXT } from "./ui/countryBars";
import { cannotJoin, chosenCountries, withCountry } from "./ui/mapChoice";
import { type RegionalRoute, regionalRoutes } from "./ui/mapRegional";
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
const NO_NATIONAL = "No national patent priced here: the colour shows the regional patent.";
const REGIONAL_TITLE = "Regional patents covering it";
const REGIONAL_HINT = "Regional patents are listed too: point at one to outline the countries it covers.";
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
  const unitary = unitaryOffice(data);
  const unitaryCode = unitary && covered(unitary) ? unitary.code : undefined; // bars and table only: the map shows countries
  const listed = unitaryCode ? [...codes, unitaryCode] : codes;
  const nameOf = (code: string) => (code === unitaryCode ? "Unitary Patent (European Patent Office)" : code === "AP" ? "ARIPO patent, one member country" : countryName(code));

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
  let regional: RegionalRoute[] = [];
  let routeCosts = new Map<string, CountryCost>(); // by route key
  const routesOfCountry = new Map<string, RegionalRoute[]>(); // priced routes only
  const price = () => {
    const base = { ...blank, display_currency: currency };
    costs = new Map(listed.flatMap((code) => {
      const cost = countryCost(code, withCountry(base, code, data), data, today);
      return cost ? [[code, cost] as const] : [];
    }));
    regional = regionalRoutes(map, data, base);
    routeCosts = new Map(regional.flatMap((route) => {
      const cost = countryCost(route.office, route.scenario, data, today);
      return cost ? [[route.key, cost] as const] : [];
    }));
    routesOfCountry.clear();
    for (const route of regional) {
      if (!routeCosts.has(route.key)) continue;
      for (const country of route.countries) routesOfCountry.set(country, [...(routesOfCountry.get(country) ?? []), route]);
    }
  };
  // Links keep the visitor's own settings (version, applicant, dates): routes rebuilt on the active scenario, per draw.
  let linkRoutes = new Map<string, Scenario>();
  const routeLink = (key: string) => {
    const scenario = linkRoutes.get(key);
    return scenario && chosen.size === 0 ? calculatorLink(scenario) : undefined;
  };
  const routesFor = (country: string | undefined) => (country ? routesOfCountry.get(country) ?? [] : []);
  const fallbackCost = (country: string | undefined) => { // a place with no national patent priced: its first regional patent
    const route = routesFor(country)[0];
    const cost = route ? routeCosts.get(route.key) : undefined;
    return cost ? { ...cost, agent: null, agentDetail: null } : undefined; // agent prices are not known per regional patent
  };
  const routeHeading = (route: RegionalRoute) => (route.countries.length > 1 ? `${route.name} (${route.countries.length} countries${route.note ? `; ${route.note}` : ""})` : route.name);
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
  const placed: [string | undefined, SVGElement][] = []; // every shape and dot, by country: regional fallback colour and outlines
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
  const costLines = (cost: CountryCost): HTMLElement[] => [
    ...(layer === "all" ? [] : [line(`${LAYER_TITLE[layer]}: ${officialOf(cost) > 0 ? amount(officialOf(cost)) : NO_FEE.toLowerCase()}`)]),
    line(`${layer === "all" ? "Official fees" : "All official fees"}: ${amount(cost.official)}`),
    ...(layer === "all" ? COST_PARTS.filter((part) => cost.parts[part] > 0).map((part) => element("span", { className: "tip-part", textContent: `${PART_TEXT[part]}: ${amount(cost.parts[part])}` })) : []),
  ];
  // Regional patents covering the place, with their cost in the layer shown; a link only while nothing is chosen (it would replace the calculation).
  const regionalLines = (country: string | undefined, areaOffice: string | undefined): HTMLElement[] => {
    const found = routesFor(country).filter((route) => route.key !== areaOffice); // an OAPI area already shows the OAPI patent
    if (found.length === 0) return [];
    return [
      element("span", { className: "tip-heading", textContent: REGIONAL_TITLE }),
      ...found.map((route) => {
        const text = `${routeHeading(route)}: ${amount(officialOf(routeCosts.get(route.key)!))}`;
        const href = pinned ? routeLink(route.key) : undefined;
        return href ? element("a", { className: "tip-part", href, textContent: text, title: "Calculate this patent" }) : element("span", { className: "tip-part", textContent: text });
      }),
    ];
  };
  // Offices that reach the place but are not priced as a regional patent here (e.g. Moldova through the European Patent Office).
  const unpricedRoutes = (country: string | undefined, shownAs: string | undefined) => {
    const priced = new Set(routesFor(country).map((route) => (route.key === "UP" ? EP_CODE : route.office)));
    const others = (country ? routes.get(country) ?? [] : []).filter((route) => route !== shownAs && !priced.has(route));
    return others.length ? [element("span", { className: "tip-route", textContent: `Also reachable through ${listText(others.map((route) => ROUTE_TEXT[route]))}.` })] : [];
  };
  const card = (name: string, code?: string, country?: string): HTMLElement[] => {
    const cost = code ? costs.get(code) : undefined;
    const place = country ? countryOf(country) ?? name : name;
    const territory = country ? map.territories?.[country] : undefined; // e.g. Greenland in Denmark's area
    const regionalPart = [...regionalLines(country, code), ...unpricedRoutes(country, code)];
    if (!code || !cost) {
      return [element("strong", { textContent: place }), line(fallbackCost(country) ? NO_NATIONAL : "Not on this map yet"), ...(territory ? [line(territory.note)] : []), ...regionalPart];
    }
    const regionalArea = code === "AP" || code === "OA";
    return [
      element("strong", { textContent: territory ? `${place} (${countryName(code)})` : regionalArea ? place : countryName(code) }),
      ...(code === "AP" ? [line(ARIPO_AREA)] : code === "OA" ? [line(OAPI_AREA)] : territory ? [line(territory.note)] : []),
      ...(regionalArea ? [] : [element("span", { className: "tip-heading", textContent: "National patent" })]),
      ...costLines(cost),
      ...(agentsShown() ? [line(`Agent fees: ${agentText(cost)}`), ...(cost.agent !== null ? [line(`Together: about ${amount(shownOf(cost))}`)] : [])] : []),
      ...(!pinned ? [] : cannotJoin(active(), code, loaded) ? [line(CANNOT_JOIN)] : [element("a", { href: calculateHref(code), textContent: calculateText(code) })]),
      ...regionalPart,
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
    placed.push([country, mark]);
    drawing.append(mark);
  }
  for (const [code, [longitude, latitude, radius = DOT_RADIUS]] of Object.entries(map.dots)) {
    const at = projection([longitude, latitude]);
    if (!at || !codes.includes(code)) continue;
    const mark = svg("circle", { cx: at[0].toFixed(PATH_DIGITS), cy: at[1].toFixed(PATH_DIGITS), r: radius, class: "area area-dot", "data-office": code });
    listen(mark, "", code, countryCode(code));
    marks.push([code, mark]);
    placed.push([countryCode(code), mark]);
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
  function drawLegend(coloured: CountryCost[]): void { // coloured: the costs the map shows
    const limits = map.bands_eur[layer].map((limit) => formatAmount(limit, RATE_BASE_CURRENCY));
    const bandText = [`Under ${limits[0]}`, ...limits.map((limit, index) => (index + 1 < limits.length ? `${limit} to ${limits[index + 1]}` : `${limit} or more`))];
    const entry = (band: string, text: string) => {
      const swatch = element("span", { className: "swatch" });
      swatch.dataset.band = band;
      return element("li", {}, [swatch, text]);
    };
    legend.replaceChildren(
      ...(coloured.some((cost) => officialOf(cost) === 0) ? [entry("zero", NO_FEE)] : []),
      ...bandText.map((text, band) => entry(String(band), text)),
      element("li", {}, [element("span", { className: "swatch swatch-none" }), "Not on this map yet"]),
      ...(codes.some((code) => chosen.has(code)) ? [element("li", {}, [element("span", { className: "swatch swatch-chosen" }), "Outlined: in your calculation"])] : []),
    );
  }

  // Rows: countries, then regional patents (the Unitary Patent is already a row). href: where the name leads, if anywhere; countries: outlined on the map.
  interface Row { key: string; heading: string; cost: CountryCost; href?: string; title?: string; countries?: string[] }
  const rows = (): Row[] => [
    ...listed.flatMap((code) => {
      const cost = costs.get(code);
      if (!cost) return [];
      // the Unitary Patent and OAPI rows are regional patents already: they outline their countries
      const members = regional.find((route) => route.key === (code === unitaryCode ? "UP" : code))?.countries;
      return [{ key: code, heading: nameOf(code), cost, ...(members ? { countries: members } : {}), ...(cannotJoin(active(), code, loaded) ? { title: CANNOT_JOIN } : { href: calculateHref(code), title: calculateText(code) }) }];
    }),
    ...regional.filter((route) => route.key !== "UP" && !listed.includes(route.key)).flatMap((route) => {
      const cost = routeCosts.get(route.key);
      const href = routeLink(route.key);
      // agent prices are not known per regional patent: official fees only
      return cost ? [{ key: route.key, heading: routeHeading(route), cost: { ...cost, agent: null, agentDetail: null }, countries: route.countries, ...(href ? { href, title: "Calculate this patent" } : {}) }] : [];
    }),
  ];
  const ordered = () => rows().sort((a, b) => shownOf(b.cost) - shownOf(a.cost) || b.cost.official - a.cost.official);
  const europeHint = "European countries show a national patent, filed at the country's own office." + (unitaryCode ? ` ${UNITARY_TEXT}` : "");
  // Pointing at a regional patent's row outlines its countries on the map.
  const outline = (countries: string[]) => {
    const set = new Set(countries);
    for (const [country, mark] of placed) mark.classList.toggle("route-member", country !== undefined && set.has(country));
    drawing.classList.toggle("outlining", set.size > 0); // the other countries fade
  };
  const outlineOn = (node: HTMLElement, countries: string[] | undefined) => {
    if (!countries) return;
    node.addEventListener("pointerenter", () => outline(countries));
    node.addEventListener("pointerleave", () => outline([]));
    node.addEventListener("focusin", () => outline(countries));
    node.addEventListener("focusout", () => outline([]));
  };

  // All countries on one scale, for the layer shown.
  function drawBars(): void {
    const parts: BarPart[] = layer !== "all" ? [layer] : agentsShown() ? [...COST_PARTS, "agent"] : COST_PARTS;
    const shownRows = ordered();
    const list = shownRows.map(({ key, heading, cost }) => ({
      code: key, heading, figure: shownOf(cost),
      parts: { ...cost.parts, ...(agentsShown() && cost.agent !== null ? { agent: cost.agent } : {}) },
      ...(officialOf(cost) === 0 ? { note: `${NO_FEE} at this stage.` } : agentsShown() && cost.agent === null ? { note: "Official fees only." } : {}),
    }));
    bars.replaceChildren(
      element("summary", { textContent: "Compare all countries and regional patents in a bar chart" }),
      element("p", { className: "hint", textContent: `${europeHint} ${REGIONAL_HINT}` }),
      ...barList(list, parts, amount),
    );
    const membersOf = new Map(shownRows.map((entry) => [entry.key, entry.countries]));
    for (const item of bars.querySelectorAll<HTMLElement>("li[data-office]")) {
      const members = membersOf.get(item.dataset.office ?? "");
      if (members) item.tabIndex = 0; // reachable by keyboard: focus outlines too
      outlineOn(item, members);
    }
  }

  // Every figure as text: countries too small to tap, and visitors who cannot use the drawing. Order follows the layer.
  function drawTable(): void {
    const list = ordered();
    const header = ["Country or regional patent", ...COST_PARTS.map((part) => PART_TEXT[part]), "Official fees", ...(agentsShown() ? ["Agent fees", "Together"] : [])];
    const table = element("table", { className: "cost-table" }, [
      element("caption", { className: "visually-hidden", textContent: "Fees by country and regional patent" }),
      element("thead", {}, [element("tr", {}, header.map((textContent) => element("th", { scope: "col", textContent })))]),
      element("tbody", {}, list.map(({ key, heading, cost, href, title, countries }) => {
        const link = href ? element("a", { href, textContent: heading, ...(title ? { title } : {}) }) : element("span", { textContent: heading, ...(title ? { title } : {}), ...(countries ? { tabIndex: 0 } : {}) });
        const row = element("tr", {}, [
          element("th", { scope: "row" }, [link]),
          ...[...COST_PARTS.map((part) => amount(cost.parts[part])), amount(cost.official), ...(agentsShown() ? [agentText(cost), cost.agent === null ? "Official fees only" : amount(shownOf(cost))] : [])].map((textContent) => element("td", { textContent })),
        ]);
        row.dataset.office = key;
        outlineOn(row, countries);
        return row;
      })),
    ]);
    const scroll = element("div", { className: "table-scroll", tabIndex: 0 }, [table]);
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "Fees by country and regional patent");
    figures.replaceChildren(
      element("summary", { textContent: "All figures as a table" }),
      element("p", { className: "hint", textContent: `Follow a name to calculate its fees. ${REGIONAL_HINT}` + (unitaryCode ? ` ${UNITARY_TEXT}` : "") }), scroll,
    );
  }

  function draw(): void {
    linkRoutes = new Map(regionalRoutes(map, loaded, { ...active(), display_currency: currency }).map((route) => [route.key, route.scenario]));
    mapTitle.textContent = agentsShown() ? "The cost of a patent, agent fees included" : LAYER_TITLE[layer];
    agentsField.hidden = layer !== "all";
    const priced = codes.filter((code) => costs.get(code)?.agent != null).map(countryName);
    agentsNote.textContent = agentsShown()
      ? `Agent fees are added for ${new Intl.ListFormat("en").format(priced)}. The other countries show official fees only: no full price range is published.` : "";
    hide();
    const band = (cost: CountryCost | undefined) => {
      const euros = cost ? convert(shownOf(cost), currency, RATE_BASE_CURRENCY, data.rates) : null;
      return euros === null ? undefined : euros === 0 ? "zero" : String(bandOf(euros, map.bands_eur[layer]));
    };
    const office = new Map(marks.map(([code, mark]) => [mark, code]));
    const coloured: CountryCost[] = [];
    for (const [country, mark] of placed) {
      const code = office.get(mark);
      const shownCost = code ? costs.get(code) : fallbackCost(country); // regional colour only where no national patent is priced
      if (shownCost) coloured.push(shownCost);
      const found = band(shownCost);
      if (found === undefined) mark.removeAttribute("data-band");
      else mark.setAttribute("data-band", found);
      mark.classList.toggle("area-none", found === undefined);
      mark.classList.toggle("chosen", code !== undefined && chosen.has(code));
    }
    drawLegend(coloured);
    drawBars();
    drawTable();
    const hint = element("p", { className: "hint", id: "version-hint", textContent: "Official fees, country by country." });
    const tabs = element("div", { className: "version-choice" }, [modeRow("map", { map: calculatorLink().replace("./", "map.html"), simple: inVersion("simple"), advanced: inVersion(ADVANCED) }), hint]);
    document.getElementById("map-tabs")?.replaceChildren(tabs);
    const params = new URLSearchParams();
    if (layer !== "all") params.set("layer", layer);
    else if (withAgents) params.set("agents", "1");
    const text = params.toString();
    const query = text ? `?${text}` : "";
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
  price(); // first pricing: the notes name the countries whose figures include a reduction
  const reduced = listed.filter((code) => costs.get(code)?.reduced).map(nameOf);
  const reducedText = reduced.length ? `, except ones open to every applicant, such as a lower fee for filing online, in ${listText(reduced)}` : "";
  const notes = [
    `Each country shows one patent filed directly at each country's own office, with one claim and no fees for pages, kept for ${data.settings.patent_term_years} years. Standard fees at today's amounts: no late fees or translations, and no reductions${reducedText}.`,
    ...(codes.includes("OA") ? ["One OAPI patent covers all its member countries in Africa, so the total is for all of them together."] : []),
    ...(codes.includes("AP") ? [`In the countries of ARIPO, the African regional office, the cost is an ARIPO patent kept in that one country. ${listText(ownPatent.map((code) => countryOf(code) ?? code))} show their own national patent.`] : []),
    "Regional patents are in each country's card, the bar chart and the table: the Unitary Patent covers the EU countries taking part; the Eurasian patent counts yearly fees for Russia only; the ARIPO patent is kept in all its member countries; other European countries show a European patent taking effect in that country alone. A regional patent covers several countries, so its total is for all of them together. Where no national patent is priced, the country is coloured by its regional patent. Cabo Verde, Comoros, Mauritius and Sao Tome and Principe are too small to draw: see the table.",
    "Each European country in colour shows a national patent, filed and renewed at that country's own office. Not every office examines it fully: some, such as the Netherlands and Lithuania, grant it without checking that the invention is new. Montenegro has no national patent here yet: it is coloured by its European patent.",
    "Agent fees are known for national patents only: regional patents show official fees.",
    "Agent fees are left out unless you add them. They are the midpoint of the range of prices that law firms and universities publish. Few firms publish prices, so these amounts are not accurate: use them as a rough guide only. They cover the work listed under each country, with one office action, and leave out writing the application, because you pay for it once. Where a step has no published price, the amount is shown as \"from\" and left out of the colours.",
    "Colours show official fees, so every country is compared on the same basis. If you add agent fees, the colours include them, so countries with a price for every step look dearer than those without one. Each kind of fee has its own colour scale.",
    "Some offices charge one fee for several stages, or nothing at a stage. Those countries are pale yellow when you show that stage alone.",
    ...(data.rates ? [`Converted at ${ratesText(data, data.rates.date, codes.flatMap((code) => (data.files[code]?.fees ?? []).map((fee) => fee.versions[0].currency)))}.`] : []),
    CREDIT,
  ];
  root.replaceChildren(
    element("div", { className: "map-controls" }, [
      element("div", { className: "field" }, [element("label", { htmlFor: "map-currency", textContent: "Show amounts in" }), currencySelect]),
      agentsField,
    ]),
    element("section", { className: "map-card" }, [mapTitle, layerGroup, agentsNote, frame, legend, bars, figures]),
    // folded: the notes are for checking, the map comes first (Lina 2026-12-30)
    element("details", { className: "map-notes" }, [element("summary", { textContent: "How this is worked out" }), element("ul", {}, notes.map((text) => element("li", { textContent: text })))]),
  );
  draw();
  root.dataset.ready = "true";
}

const root = document.getElementById("cost-map");
if (root) {
  startMap(root).catch(() => root.replaceChildren(element("p", { textContent: "The fee data could not be loaded. Reload the page to try again." })));
}
