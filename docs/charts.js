"use strict";

const charts = window.WASHINGTON_PHEVS;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function addOptions(select, values) {
  for (const value of values) {
    const option = element("option", value);
    option.value = value;
    select.append(option);
  }
}

const countFormat = new Intl.NumberFormat("en-US");
const shareFormat = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const growthFormat = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const changeFormat = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const rateFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function selectTooltipFields(label) {
  return label.split("; ").flatMap(part => {
    const split = part.indexOf(": ");
    return split < 0 ? [] : [[part.slice(0, split), part.slice(split + 2)]];
  });
}

const tooltip = document.querySelector("#chart-tooltip");
let tooltipTarget = null;

function moveTooltip(x, y) {
  const left = Math.max(8, Math.min(x + 14, window.innerWidth - tooltip.offsetWidth - 8));
  const top = y + 14 + tooltip.offsetHeight < window.innerHeight
    ? y + 14
    : Math.max(8, y - tooltip.offsetHeight - 12);
  tooltip.style.left = left + "px";
  tooltip.style.top = top + "px";
}

function showTooltip(mark, title, fields, x, y) {
  if (tooltipTarget !== mark) {
    const list = element("dl");
    for (const [label, value] of fields) {
      list.append(element("dt", label), element("dd", value));
    }
    tooltip.replaceChildren(element("strong", title), list);
    tooltipTarget = mark;
  }
  tooltip.hidden = false;
  moveTooltip(x, y);
}

function hideTooltip() {
  tooltip.hidden = true;
  tooltipTarget = null;
}

function bindChartTooltips(container, getInfo, allowTap = false) {
  let tapStart = null;
  const movedPastTap = event => Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) > 10;
  const inspect = event => {
    const mark = event.target.closest("[aria-label]");
    const info = mark && getInfo(mark);
    if (!info) {
      hideTooltip();
      return;
    }
    showTooltip(mark, info.title, info.fields, event.clientX, event.clientY);
  };
  container.addEventListener("pointermove", event => {
    if (event.pointerType !== "touch") {
      inspect(event);
    } else if (tapStart?.id === event.pointerId && movedPastTap(event)) {
      tapStart = null;
    }
  });
  container.addEventListener("pointerleave", event => {
    if (event.pointerType !== "touch") hideTooltip();
  });
  if (!allowTap) return;

  container.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch" && event.isPrimary) {
      tapStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
  });
  container.addEventListener("pointercancel", event => {
    if (tapStart?.id === event.pointerId) tapStart = null;
  });
  container.addEventListener("pointerup", event => {
    if (tapStart?.id !== event.pointerId) return;
    const isTap = !movedPastTap(event);
    tapStart = null;
    if (isTap) inspect(event);
  });
  container.addEventListener("click", event => {
    if (event.pointerType !== "touch" && !event.sourceCapabilities?.firesTouchEvents) inspect(event);
  });
}

function renderInlineChart(container, svgName, title) {
  container.innerHTML = charts.svg[svgName];
  container.querySelector("svg").setAttribute("aria-label", title);
}

function rankedBars(entries, label) {
  const max = entries[0][1];
  const list = element("ol", undefined, "model-list");
  list.setAttribute("aria-label", label);
  for (const [model, count] of entries) {
    const item = element("li");
    const line = element("div", undefined, "model-line");
    line.append(element("span", model, "model-name"), element("span", countFormat.format(count), "model-count"));
    const track = element("span", undefined, "model-track");
    track.setAttribute("aria-hidden", "true");
    const fill = element("span", undefined, "model-fill");
    fill.style.setProperty("--share", (count / max * 100) + "%");
    track.append(fill);
    item.append(line, track);
    list.append(item);
  }
  return list;
}

function loadExplorer() {
  const countyMap = document.getElementById("county-map");
  const countySelect = document.getElementById("county-select");
  const makeSelect = document.getElementById("make-select");
  const modelRanking = document.getElementById("model-ranking");
  const modelScope = document.getElementById("model-scope");
  const legend = document.getElementById("legend-values");
  const mapScope = document.getElementById("map-scope");
  const detailLine = document.getElementById("county-details");
  const measureControls = [...document.querySelectorAll('input[name="map-measure"]')];
  const countyDetails = new Map(charts.counties.map(row => [row.county, row]));
  const makes = [...new Set(charts.models.map(row => row.make))].sort();
  const rateLabels = ["0", "0.5", "1.0", "1.5", "2.0", "2.5"];
  const countLabels = ["0", "600", "1,200", "1,800", "2,400", "3,000"];

  addOptions(countySelect, countyDetails.keys());
  addOptions(makeSelect, makes);
  countyMap.innerHTML = charts.svg["county-map"];
  const mapSvg = countyMap.querySelector("svg");
  const shapes = new Map();
  for (const shape of mapSvg.querySelectorAll("path[aria-label]")) {
    const county = selectTooltipFields(shape.getAttribute("aria-label")).find(([label]) => label === "County")?.[1];
    if (!countyDetails.has(county)) continue;
    shape.dataset.county = county;
    shape.dataset.rateFill = shape.getAttribute("fill");
    shape.setAttribute("aria-label", county + " County");
    shapes.set(county, shape);
  }

  function updateMap() {
    const isRate = measureControls[0].checked;
    const label = isRate ? "Registrations per 1,000 residents" : "Total registrations";
    mapScope.textContent = label;
    mapSvg.setAttribute("aria-label", "Washington county map of " + label.toLowerCase());
    legend.replaceChildren(...(isRate ? rateLabels : countLabels).map(value => element("span", value)));
    for (const [county, shape] of shapes) {
      shape.setAttribute("fill", isRate ? shape.dataset.rateFill : charts.countColors[county]);
      shape.classList.toggle("is-selected", county === countySelect.value);
    }
    const selected = shapes.get(countySelect.value);
    if (selected) selected.parentNode.append(selected);
    const detail = countyDetails.get(countySelect.value);
    detailLine.hidden = !detail;
    if (detail) {
      detailLine.textContent = [
        detail.county + " County",
        countFormat.format(detail.registrations) + " registrations",
        rateFormat.format(detail.rate) + " per 1,000 residents",
        countFormat.format(detail.population) + " residents",
        "Leading make(s) " + detail.leading_make,
      ].join(" · ");
    }
  }

  function updateModels() {
    const county = countySelect.value;
    const make = makeSelect.value;
    const counts = new Map();
    let total = 0;
    for (const row of charts.models) {
      if ((county && row.county !== county) || (make && row.make !== make)) continue;
      counts.set(row.model, (counts.get(row.model) || 0) + row.registrations);
      total += row.registrations;
    }
    const geography = county ? county + " County" : "All Washington";
    const parts = [geography, make, countFormat.format(total) + (total === 1 ? " matching registration" : " matching registrations")];
    modelScope.textContent = parts.filter(Boolean).join(" · ");

    if (!total) {
      modelRanking.replaceChildren(element("p", "No registrations match these filters.", "empty-message"));
      return;
    }

    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
    modelRanking.replaceChildren(rankedBars(top, "Top models by registration count"));
  }

  function updateAll() {
    updateMap();
    updateModels();
  }

  for (const control of measureControls) control.addEventListener("change", updateMap);
  countySelect.addEventListener("change", updateAll);
  makeSelect.addEventListener("change", updateModels);
  countyMap.addEventListener("click", event => {
    const shape = event.target.closest("[data-county]");
    if (!shape) return;
    countySelect.value = countySelect.value === shape.dataset.county ? "" : shape.dataset.county;
    updateAll();
  });
  document.getElementById("reset").addEventListener("click", () => {
    measureControls[0].checked = true;
    countySelect.value = "";
    makeSelect.value = "";
    hideTooltip();
    updateAll();
  });

  bindChartTooltips(countyMap, mark => {
    const detail = countyDetails.get(mark.dataset.county);
    return detail && {
      title: detail.county + " County",
      fields: [
        ["Registrations", countFormat.format(detail.registrations)],
        ["Per 1,000 residents", rateFormat.format(detail.rate)],
        ["2025 population", countFormat.format(detail.population)],
        ["Leading make(s)", detail.leading_make],
      ],
    };
  });

  updateAll();
}


function loadRegression() {
  const plot = document.getElementById("regression");
  const select = document.getElementById("factor-select");
  const correlation = document.getElementById("pearson-correlation");
  const options = new Map(charts.regressionOptions.map(option => [option.factor, option]));

  function updatePlot() {
    const { factor, correlation: pearson, svg } = options.get(select.value);
    hideTooltip();
    renderInlineChart(plot, svg, factor + " and PHEV registrations per 1,000 residents");
    correlation.textContent = "Pearson r = " + pearson.toFixed(3);
  }

  addOptions(select, options.keys());
  select.parentElement.hidden = false;
  select.addEventListener("change", updatePlot);
  bindChartTooltips(plot, mark => {
    const data = new Map(selectTooltipFields(mark.getAttribute("aria-label")));
    return data.has("County") && {
      title: data.get("County") + " County",
      fields: [
        [select.value, data.get("Factor value")],
        ["Per 1,000 residents", data.get("Registration rate")],
        ["Registrations", data.get("Registrations")],
        ["2025 population", data.get("Population")],
      ],
    };
  }, true);
  updatePlot();
}

function loadHeatmap(growth) {
  const plot = document.getElementById("heatmap");
  const select = document.getElementById("market-select");
  const status = document.getElementById("heatmap-status");
  const minimum = charts.minCountyRegistrations;
  const brandKey = (county, make) => county + "|" + make;
  const brandShares = new Map(charts.brandShare.map(row => [brandKey(row.county, row.brand), row]));
  // Every county with at least one registration has rows; the default view shows only those above the cutoff.
  const totals = new Map(charts.brandShare.filter(row => row.county !== "Statewide").map(row => [row.county, row.total]));
  const isSmall = county => county !== "Statewide" && totals.get(county) < minimum;
  const plural = (count, one, many) => count + " " + (count === 1 ? one : many);
  const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

  function heatmapStatus(category) {
    if (!category) {
      const count = [...totals.keys()].filter(county => !isSmall(county)).length;
      return plural(count, "county", "counties") + " and the statewide benchmark";
    }
    const members = [...growth.values()].filter(row => row.category === category).map(row => row.county);
    const shown = members.filter(county => totals.has(county));
    const faded = shown.filter(isSmall).length;
    const missing = members.filter(county => !totals.has(county));
    const parts = [plural(shown.length, "county", "counties") + " and the statewide benchmark"];
    if (faded) parts.push(plural(faded, "faded row has", "faded rows have") + " fewer than " + minimum + " registrations");
    if (missing.length) parts.push(listFormat.format(missing) + (missing.length === 1 ? " has" : " have") + " no registrations");
    return parts.join(" · ");
  }

  function updatePlot() {
    const category = select.value;
    const svg = category ? "brand-share-" + (charts.marketCategories.indexOf(category) + 1) : "brand-share";
    hideTooltip();
    renderInlineChart(plot, svg, "Brand share by county · " + select.selectedOptions[0].textContent);
    status.textContent = heatmapStatus(category);
  }

  addOptions(select, charts.marketCategories);
  select.closest(".chart-controls").hidden = false;
  select.addEventListener("change", updatePlot);
  bindChartTooltips(plot, mark => {
    const data = new Map(selectTooltipFields(mark.getAttribute("aria-label")));
    const row = brandShares.get(brandKey(data.get("Area"), data.get("Manufacturer")));
    const fields = row && [
      ["Brand share", shareFormat.format(row.share)],
      ["Versus statewide", changeFormat.format(row.difference_pp) + " pp"],
      ["Registrations", countFormat.format(row.registrations) + " of " + countFormat.format(row.total)],
    ];
    if (row && isSmall(row.county)) fields.push(["Note", "Small sample: fewer than " + minimum + " registrations"]);
    return row && { title: row.county + " · " + row.brand, fields };
  }, true);
  updatePlot();
}

function loadMarketOpportunity(growth) {
  const plot = document.getElementById("growth");
  renderInlineChart(plot, "county-growth", "Market opportunity by county");
  bindChartTooltips(plot, mark => {
    const data = new Map(selectTooltipFields(mark.getAttribute("aria-label")));
    const row = growth.get(data.get("County"));
    return row && {
      title: row.county + " County",
      fields: [
        ["Market category", row.category],
        ["2020–2025 growth", growthFormat.format(row.growth)],
        ["Per 1,000 residents", rateFormat.format(row.rate)],
        ["Registrations", countFormat.format(row.registrations)],
        ["2025 population", countFormat.format(row.population)],
      ],
    };
  });
}

if (charts) {
  const growth = new Map(charts.growth.map(row => [row.county, row]));
  loadExplorer();
  loadRegression();
  loadMarketOpportunity(growth);
  loadHeatmap(growth);

  document.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch") hideTooltip();
  }, { capture: true, passive: true });
  window.addEventListener("scroll", hideTooltip, { passive: true, capture: true });
  window.addEventListener("resize", hideTooltip);
}
