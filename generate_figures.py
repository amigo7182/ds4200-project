"""Export the notebook's Altair figures and aggregate data for the static website."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET

import altair as alt
import nbformat


def run_notebook(root):
    notebook = nbformat.read(root / "EV_Project.ipynb", as_version=4)
    scope = {}
    for index, cell in enumerate(notebook.cells, 1):
        if cell.cell_type == "code":
            exec(compile(cell.source, f"EV_Project.ipynb cell {index}", "exec"), scope)
    return scope


def build_charts(scope):
    county_data = scope["county_summary"].drop(columns="population_2020")
    colors = scope["SEQUENTIAL"]
    style = scope["style"]

    def county_map(field, maximum):
        return style(
            alt.Chart(county_data)
            .mark_geoshape(stroke="white", strokeWidth=1.2)
            .encode(
                color=alt.Color(f"{field}:Q", scale=alt.Scale(domain=[0, maximum], range=colors), legend=None),
                tooltip=[alt.Tooltip("county:N", title="County")],
            )
            .project(type="albers", rotate=[120, 0, 0], parallels=[45, 49])
            .properties(width=530, height=350)
        )

    model_summary = (
        scope["model_counts"].groupby("model", as_index=False)["registrations"].sum()
        .sort_values(["registrations", "model"], ascending=[False, True]).head(10)
    )
    model_base = alt.Chart(model_summary).encode(
        y=alt.Y("model:N", sort=model_summary["model"].tolist(),
                title=None, axis=alt.Axis(ticks=False, labelLimit=225)),
        x=alt.X("registrations:Q", title="Registrations", scale=alt.Scale(domain=[0, 1300]),
                axis=alt.Axis(tickCount=4, format=",d")),
    )
    model_bars = model_base.mark_bar(color=scope["TEAL"], size=13, cornerRadiusEnd=3)
    model_labels = model_base.mark_text(align="left", dx=5, fontSize=11).encode(
        text=alt.Text("registrations:Q", format=",d")
    )

    def website_figure(chart, width):
        result = chart.properties(width=width)
        result.title = alt.Undefined
        return result

    return {
        "manufacturers": website_figure(scope["manufacturer_chart"], 470),
        "county-map": county_map("rate", 2.5),
        "county-count": county_map("registrations", 3000),
        "statewide-models": style((model_bars + model_labels).properties(width=260, height=255)),
        "brand-share": website_figure(scope["heatmap"], 570),
        "electric-range": website_figure(scope["range_chart"], 440),
        "county-growth": website_figure(scope["growth_chart"], 625),
    }


def county_colors(svg):
    """Read the count-mode fills from the rendered Altair map."""
    tree = ET.fromstring(svg)
    colors = {}
    for path in tree.iter("{http://www.w3.org/2000/svg}path"):
        match = re.search(r"County: ([^;]+)", path.get("aria-label", ""))
        if match:
            colors[match.group(1)] = path.attrib["fill"]
    return colors


def squarify(counts, x, y, width, height):
    """Fit descending counts into rectangles using the project's existing treemap layout."""
    scale = width * height / sum(counts)
    areas = [count * scale for count in counts]
    rows = []

    def worst_ratio(strip, side):
        area = sum(strip)
        return max(side**2 * max(strip) / area**2, area**2 / (side**2 * min(strip)))

    while areas:
        side = min(width, height)
        strip = [areas.pop(0)]
        while areas and worst_ratio([*strip, areas[0]], side) <= worst_ratio(strip, side):
            strip.append(areas.pop(0))

        if width >= height:
            thickness = sum(strip) / height
            offset = y
            for area in strip:
                length = area / thickness
                rows.append([x, offset, thickness, length])
                offset += length
            x += thickness
            width -= thickness
        else:
            thickness = sum(strip) / width
            offset = x
            for area in strip:
                length = area / thickness
                rows.append([offset, y, length, thickness])
                offset += length
            y += thickness
            height -= thickness
    return rows


def county_treemap(scope):
    by_county = scope["ev"].groupby(["county", "make"]).size().unstack(fill_value=0)
    totals = by_county.sum(axis=1).sort_values(ascending=False, kind="stable")
    width, height = 950, 440
    counties = []
    for (county, count), rect in zip(totals.items(), squarify(totals.tolist(), 0, 0, width, height)):
        x, y, w, h = rect
        makes = by_county.loc[county]
        makes = makes[makes.gt(0)].sort_values(ascending=False, kind="stable")
        inset = min(1.5, w / 8, h / 8)
        has_header = w >= len(county) * 7 + 15 and h > 32
        header = 21 if has_header else inset
        inner = [x + inset, y + header, w - 2 * inset, h - header - inset]
        brands = [
            {"make": make, "count": int(n), "rect": [round(value, 3) for value in mark]}
            for (make, n), mark in zip(makes.items(), squarify(makes.tolist(), *inner))
        ]
        counties.append({
            "county": county, "count": int(count), "header": has_header,
            "rect": [round(value, 3) for value in rect], "brands": brands,
        })
    return {"width": width, "height": height, "counties": counties}


def write_website_assets(scope, charts, assets, rendered_dir):
    svgs = {}
    for name, chart in charts.items():
        if rendered_dir:
            svgs[name] = (rendered_dir / f"{name}.svg").read_text(encoding="utf-8")
        else:
            stream = BytesIO()
            chart.save(stream, format="svg")
            svgs[name] = stream.getvalue().decode("utf-8")
        if name != "county-count":
            (assets / f"{name}.svg").write_text(svgs[name], encoding="utf-8")

    fields = ["county", "population", "registrations", "rate", "leading_make"]
    counties = scope["county_summary"][fields].sort_values("county").to_dict("records")
    count_colors = county_colors(svgs["county-count"])
    assert set(count_colors) == set(county_colors(svgs["county-map"])) == {row["county"] for row in counties}
    data = {
        "counties": counties,
        "models": scope["model_counts"].to_dict("records"),
        "countColors": count_colors,
        "treemap": county_treemap(scope),
        "brandShare": scope["heat_data"][["county", "brand", "registrations", "total", "share", "difference_pp"]].to_dict("records"),
        "growth": scope["county_growth"][["county", "registrations", "population", "rate", "growth"]].to_dict("records"),
        "svg": {name: svgs[name] for name in ("county-map", "brand-share", "county-growth")},
    }
    js = "window.WASHINGTON_PHEVS = " + json.dumps(data, ensure_ascii=True, separators=(",", ":")) + ";\n"
    (assets / "chart-data.js").write_text(js, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--specs-dir", type=Path, help="Export Vega-Lite specs for a separate SVG renderer.")
    parser.add_argument("--rendered-dir", type=Path, help="Use SVGs rendered from those Vega-Lite specs.")
    args = parser.parse_args()
    root = Path.cwd()
    scope = run_notebook(root)
    charts = build_charts(scope)
    if args.specs_dir:
        args.specs_dir.mkdir(parents=True, exist_ok=True)
        for name, chart in charts.items():
            chart.save(args.specs_dir / f"{name}.json")
        if not args.rendered_dir:
            return
    assets = root / "website" / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    write_website_assets(scope, charts, assets, args.rendered_dir)


if __name__ == "__main__":
    main()
