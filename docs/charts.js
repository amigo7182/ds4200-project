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
    if (event.pointerType !== "touch") inspect(event);
  });
  if (allowTap) container.addEventListener("click", inspect);
  container.addEventListener("pointerleave", hideTooltip);
}

function enhanceInlineChart(id, svgName, title, fieldsFor, allowTap = true) {
  const container = document.getElementById(id);
  container.innerHTML = charts.svg[svgName];
  container.querySelector("svg").setAttribute("aria-label", title);
  bindChartTooltips(container, fieldsFor, allowTap);
}

function rankedBars(entries, label, fills) {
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
    if (fills) fill.style.backgroundColor = fills.get(model);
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


function loadCountyTreemap() {
  const view = document.querySelector("#county-treemap");
  if (!view || !charts.treemap) return;
  const select = view.querySelector("#treemap-county");
  const back = view.querySelector("#treemap-back");
  const overview = view.querySelector("#treemap-overview");
  const detail = view.querySelector("#treemap-detail");
  const plot = view.querySelector("#treemap-tiles");
  const ranking = view.querySelector("#treemap-ranking");
  const title = view.querySelector("#treemap-rank-title");
  const totalText = view.querySelector("#treemap-rank-total");
  const { width, height, counties } = charts.treemap;
  const byCounty = new Map(counties.map(row => [row.county, row]));
  const statewide = new Map();

  for (const county of counties) {
    for (const { make, count } of county.brands) {
      statewide.set(make, (statewide.get(make) || 0) + count);
    }
  }
  const ordered = entries => [...entries].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const statewideMakes = ordered(statewide);
  const statewideTotal = statewideMakes.reduce((sum, [, count]) => sum + count, 0);
  const palette = [
    "#12655e", "#315d93", "#695091", "#9e4a26", "#a13e67",
    "#466e31", "#705848", "#285d71", "#77572d", "#46578b",
    "#ae3845", "#427171", "#80623b", "#644c78", "#496151",
  ];
  const fills = new Map(statewideMakes.map(([make], index) => [make, palette[index % palette.length]]));

  function svgElement(tag, attributes, content) {
    const mark = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) mark.setAttribute(name, value);
    if (content !== undefined) mark.textContent = content;
    return mark;
  }

  function tile(rect, attributes) {
    const [x, y, tileWidth, tileHeight] = rect;
    return svgElement("rect", { x, y, width: tileWidth, height: tileHeight, ...attributes });
  }

  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`, width, height, role: "img",
    "aria-label": "Treemap of Washington registrations grouped by county and manufacturer",
  });
  const marks = document.createDocumentFragment();

  for (const row of counties) {
    const [x, y, tileWidth] = row.rect;
    marks.append(tile(row.rect, {
      fill: "#e8f0eb", stroke: "white", "stroke-width": 1.6,
      "data-county": row.county, "aria-label": row.county + " County, " + countFormat.format(row.count) + " registrations",
    }));
    if (row.header) {
      const text = row.county + " · " + countFormat.format(row.count);
      marks.append(svgElement("text", {
        x: x + 6, y: y + 14, "font-size": 13, "font-weight": 700, fill: "#162c2a",
        "aria-hidden": "true",
      }, tileWidth > text.length * 7 + 12 ? text : row.county));
    }
    for (const brand of row.brands) {
      const [bx, by, bw, bh] = brand.rect;
      marks.append(tile(brand.rect, {
        fill: fills.get(brand.make), stroke: "white", "stroke-width": 0.9,
        "data-county": row.county, "data-make": brand.make,
        "aria-label": row.county + " County, " + brand.make + ", " + countFormat.format(brand.count) + " registrations",
      }));
      if (bw > brand.make.length * 7 + 12 && bh > 20) {
        marks.append(svgElement("text", {
          x: bx + 6, y: by + 15, fill: "white", "font-size": 13, "font-weight": 650,
          "aria-hidden": "true",
        }, brand.make));
      }
    }
  }
  svg.append(marks);
  plot.replaceChildren(svg);

  function showRanking(value, focusTitle) {
    const row = byCounty.get(value);
    const values = value === "statewide"
      ? statewideMakes
      : ordered(row ? row.brands.map(({ make, count }) => [make, count]) : []);
    const total = value === "statewide" ? statewideTotal : (row?.count ?? 0);
    title.textContent = value === "statewide" ? "Washington statewide manufacturer ranking" : value + " County manufacturer ranking";
    const countLabel = total === 1 ? " registration" : " registrations";
    totalText.textContent = countFormat.format(total) + countLabel;
    if (!values.length) {
      ranking.replaceChildren(element("p", "No registrations in this county.", "empty-message"));
    } else {
      ranking.replaceChildren(rankedBars(values, "Manufacturers ranked by registration count", fills));
    }
    hideTooltip();
    overview.hidden = true;
    detail.hidden = false;
    back.hidden = false;
    select.value = value;
    if (focusTitle) title.focus();
  }

  function showOverview(returnFocus) {
    hideTooltip();
    detail.hidden = true;
    back.hidden = true;
    overview.hidden = false;
    select.value = "";
    if (returnFocus) plot.focus();
  }

  addOptions(select, charts.counties.map(row => row.county));
  view.querySelector(".treemap-controls").hidden = false;
  back.addEventListener("click", () => showOverview(true));
  select.addEventListener("change", () => {
    if (select.value) showRanking(select.value, false);
    else showOverview(false);
  });
  plot.addEventListener("click", event => {
    const mark = event.target.closest("[data-county]");
    if (mark) showRanking(mark.dataset.county, true);
  });
  bindChartTooltips(plot, mark => {
    const row = byCounty.get(mark.dataset.county);
    if (!row) return null;
    const brand = row.brands.find(brand => brand.make === mark.dataset.make);
    return brand ? {
      title: row.county + " County · " + brand.make,
      fields: [
        ["Registrations", countFormat.format(brand.count)],
        ["County share", shareFormat.format(brand.count / row.count)],
      ],
    } : {
      title: row.county + " County",
      fields: [
        ["Registrations", countFormat.format(row.count)],
        ["Statewide share", shareFormat.format(row.count / statewideTotal)],
      ],
    };
  });
}

if (charts) {
  loadExplorer();
  loadCountyTreemap();
  const brandKey = (county, make) => county + "|" + make;
  const brandShares = new Map(charts.brandShare.map(row => [brandKey(row.county, row.brand), row]));
  const growth = new Map(charts.growth.map(row => [row.county, row]));

  enhanceInlineChart("heatmap", "brand-share", "Brand share by county", mark => {
    const data = new Map(selectTooltipFields(mark.getAttribute("aria-label")));
    const row = brandShares.get(brandKey(data.get("Area"), data.get("Manufacturer")));
    return row && {
      title: row.county + " · " + row.brand,
      fields: [
        ["Brand share", shareFormat.format(row.share)],
        ["Versus statewide", changeFormat.format(row.difference_pp) + " pp"],
        ["Registrations", countFormat.format(row.registrations) + " of " + countFormat.format(row.total)],
      ],
    };
  });
  enhanceInlineChart("growth", "county-growth", "County population growth and registration rates", mark => {
    const data = new Map(selectTooltipFields(mark.getAttribute("aria-label")));
    const row = growth.get(data.get("County"));
    return row && {
      title: row.county + " County",
      fields: [
        ["2020–2025 growth", growthFormat.format(row.growth)],
        ["Per 1,000 residents", rateFormat.format(row.rate)],
        ["Registrations", countFormat.format(row.registrations)],
        ["2025 population", countFormat.format(row.population)],
      ],
    };
  }, false);
  window.addEventListener("scroll", hideTooltip, { passive: true, capture: true });
  window.addEventListener("resize", hideTooltip);
}
