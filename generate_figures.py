"""Export the notebook's Altair figures and aggregate data for the static website."""

import argparse
from io import StringIO
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET

import altair as alt
import nbformat
import pandas as pd


MARKET_COLORS = {
    "Established Market": "#a45226",
    "Established Growth Opportunity": "#326a9b",
    "Low Priority": "#687484",
    "Potential Untapped Market": "#267a5a",
}
HIDDEN_HEATMAP_BRANDS = ["Other", "Lexus"]

FACTOR_AXIS = {
    "Median Household Income": ("Median household income (2025 USD)", "$,.0f"),
    "GDP per Capita": ("GDP per capita (2024 USD)", "$,.0f"),
    "Population Density": ("Residents per square mile", ",.0f"),
    "Median Age": ("Median age (years)", ".1f"),
    "Homeownership Rate": ("Owner-occupied households", ".0%"),
    "Educational Attainment": ("Residents with a bachelor’s degree or higher", ".0%"),
    "Average Commute Time": ("Average commute time (minutes)", ".1f"),
    "Detached Housing Rate": ("Detached single-unit housing", ".0%"),
    "Median Home Value": ("Median home value (USD)", "$,.0f"),
    "Poverty Rate": ("Poverty rate", ".0%"),
}


def run_notebook(root):
    notebook = nbformat.read(root / "EV_Project.ipynb", as_version=4)
    scope = {}
    for index, cell in enumerate(notebook.cells, 1):
        if cell.cell_type == "code":
            exec(compile(cell.source, f"EV_Project.ipynb cell {index}", "exec"), scope)
    return scope


def market_categories(county_growth):
    high_growth = county_growth["growth"].ge(county_growth["growth"].median())
    high_rate = county_growth["rate"].ge(county_growth["rate"].median())
    return pd.Series(list(zip(high_growth, high_rate)), index=county_growth.index).map({
        (False, True): "Established Market",
        (True, True): "Established Growth Opportunity",
        (False, False): "Low Priority",
        (True, False): "Potential Untapped Market",
    })


def socioeconomic_charts(root, style):
    """Read the county data saved in ProjectViz's regression output."""
    notebook = nbformat.read(root / "ProjectViz.ipynb", as_version=4)
    cell = next(cell for cell in notebook.cells if cell.source.rstrip().splitlines()[-1:] == ["socioeconomic_chart"])
    html = next(output.data["text/html"] for output in cell.outputs if "text/html" in output.get("data", {}))
    spec, _ = json.JSONDecoder().raw_decode(html[html.index('{"config"'):])
    county_data = pd.DataFrame(spec["datasets"][spec["data"]["name"]]).rename(columns={
        "County": "county", "Population 2025": "population",
        "Registrations per 1000 residents": "rate", "Matching PHEV registrations": "registrations",
    })
    factors = next(param for param in spec["params"] if param["name"] == "factor")["bind"]["options"]
    correlations = county_data[factors].corrwith(county_data["rate"])

    figures = {}
    options = []
    for index, factor in enumerate(factors):
        axis_title, number_format = FACTOR_AXIS[factor]
        data = county_data[["county", "population", "rate", "registrations", factor]].rename(columns={factor: "value"})
        base = alt.Chart(data).encode(
            x=alt.X("value:Q", title=axis_title, scale=alt.Scale(zero=False),
                    axis=alt.Axis(format=number_format, tickCount=6)),
            y=alt.Y("rate:Q", title="PHEV registrations per 1,000 residents",
                    scale=alt.Scale(domain=[-0.1, 2.7]),
                    axis=alt.Axis(values=[0, 0.5, 1, 1.5, 2, 2.5], format=".1f")),
        )
        points = base.mark_circle(color="#3274a1", opacity=0.75, stroke="white", strokeWidth=0.8).encode(
            size=alt.Size("population:Q", title="County population", scale=alt.Scale(range=[60, 1000]),
                          legend=alt.Legend(orient="right", format=".2~s", values=[100_000, 1_000_000, 2_000_000])),
            tooltip=[
                alt.Tooltip("county:N", title="County"),
                alt.Tooltip("value:Q", title="Factor value", format=number_format),
                alt.Tooltip("rate:Q", title="Registration rate", format=".3f"),
                alt.Tooltip("registrations:Q", title="Registrations", format=",d"),
                alt.Tooltip("population:Q", title="Population", format=",d"),
            ],
        )
        line = base.transform_regression("value", "rate").mark_line(
            color="#ab592c", strokeDash=[6, 4], strokeWidth=2,
        )
        name = f"socioeconomic-{index}" if index else "socioeconomic"
        figures[name] = style((points + line).properties(width=610, height=350))
        options.append({"factor": factor, "correlation": float(correlations[factor]), "svg": name})
    return figures, options


def brand_share_data(scope):
    """Repeat the notebook's brand-share calculation for every county with a registration.

    The notebook heatmap keeps only counties with at least MIN_COUNTY_REGISTRATIONS, which
    leaves almost no rows for the low-rate market categories. The website's category views
    need the smaller counties too, so this adds them without changing the notebook's rows.
    """
    brands, order = scope["brands"], scope["heat_order"]
    table = pd.crosstab(brands["county"], brands["brand"]).reindex(
        index=scope["county_counts"].index, columns=order, fill_value=0,
    )
    table.loc["Statewide"] = brands["brand"].value_counts().reindex(order, fill_value=0)
    data = table.stack().rename("registrations").reset_index()
    data["total"] = data.groupby("county")["registrations"].transform("sum")
    data["share"] = data["registrations"] / data["total"]
    data["difference_pp"] = ((data["share"] - data["brand"].map(scope["statewide_share"])) * 100).round(1)
    data["row"] = data["county"] + "  ·  " + data["total"].map("{:,}".format)
    notebook_rows = data.loc[data["county"].isin(scope["heat_data"]["county"])].reset_index(drop=True)
    pd.testing.assert_frame_equal(notebook_rows, scope["heat_data"])
    return data


def build_charts(scope, growth, heat_data):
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

    range_makes = scope["make_counts"].head(5).index.tolist()
    maker_ranges = scope["ev"][["make", "miles"]].dropna(subset=["miles"])
    maker_ranges = maker_ranges.loc[maker_ranges["make"].isin(range_makes)]
    range_by_make = style(
        alt.Chart(maker_ranges)
        .mark_boxplot(
            extent="min-max", size=16,
            box={"fill": scope["LIGHT_TEAL"], "stroke": scope["TEAL"]},
            median={"color": scope["INK"], "opacity": 1, "thickness": 2},
            rule={"color": scope["TEAL"], "strokeWidth": 1.5},
            ticks={"color": scope["TEAL"], "size": 8, "thickness": 1.25},
        )
        .encode(
            y=alt.Y("make:N", sort=range_makes, title=None, axis=alt.Axis(ticks=False)),
            x=alt.X("miles:Q", title="Reported electric-only range (miles)",
                    scale=alt.Scale(domain=[25, 60]),
                    axis=alt.Axis(values=list(range(25, 61, 5)))),
        )
        .properties(width=465, height=180)
    )

    growth_dots = scope["growth_points"].properties(data=growth).mark_circle(
        size=65, opacity=1, stroke="white", strokeWidth=0.8,
    ).encode(color=alt.Color(
        "category:N", title=None,
        scale=alt.Scale(domain=list(MARKET_COLORS), range=list(MARKET_COLORS.values())),
        legend=alt.Legend(orient="bottom", columns=2, labelLimit=300, symbolSize=65),
    ))
    growth_chart = style((scope["growth_rule"] + scope["rate_rule"] + growth_dots).properties(width=625, height=360))

    # Reuse the notebook heatmap with rows for every county. The overview keeps the notebook's
    # cutoff. Category views list all of their counties and fade the rows below it, because
    # a handful of registrations can swing a share. Clamping keeps the notebook's color
    # domain, so faded rows with very high shares do not stretch the scale for the others.
    minimum = scope["MIN_COUNTY_REGISTRATIONS"]
    small_sample = (alt.datum.total < minimum) & (alt.datum.county != "Statewide")
    rows = heat_data.drop_duplicates("county").sort_values("total", ascending=False, kind="stable")["row"].tolist()
    cells, labels = (layer.copy(deep=True) for layer in scope["heatmap"].layer)
    for layer in (cells, labels):
        layer.encoding.y["sort"] = rows
    cells.encoding.color["scale"]["clamp"] = True
    cells = cells.encode(opacity=alt.when(small_sample).then(alt.value(0.4)).otherwise(alt.value(1)))
    label_color = labels.encoding.color
    label_color["condition"] = [{"test": small_sample, "value": label_color["value"]}, *label_color["condition"]]

    heatmap = website_figure(scope["heatmap"], 570)
    heatmap.data = heat_data
    heatmap.layer = [cells, labels]
    # Filter the display after calculating shares from all registrations.
    heatmap = heatmap.transform_filter(~alt.FieldOneOfPredicate(field="brand", oneOf=HIDDEN_HEATMAP_BRANDS))
    heatmaps = {"brand-share": heatmap.transform_filter(alt.datum.total >= minimum)}
    for index, category in enumerate(MARKET_COLORS, 1):
        counties = growth.loc[growth["category"].eq(category), "county"].tolist()
        heatmaps[f"brand-share-{index}"] = heatmap.transform_filter(
            alt.FieldOneOfPredicate(field="county", oneOf=["Statewide", *counties]),
        )

    return {
        "manufacturers": website_figure(scope["manufacturer_chart"], 470),
        "county-map": county_map("rate", 2.5),
        "county-count": county_map("registrations", 3000),
        "statewide-models": style((model_bars + model_labels).properties(width=260, height=255)),
        "range-by-make": range_by_make,
        "electric-range": website_figure(scope["range_chart"], 440),
        "county-growth": growth_chart,
        **heatmaps,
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


def write_website_assets(scope, charts, assets, rendered_dir, growth, heat_data, regression_options):
    svgs = {}
    for name, chart in charts.items():
        if rendered_dir:
            svgs[name] = (rendered_dir / f"{name}.svg").read_text(encoding="utf-8")
        else:
            stream = StringIO()
            chart.save(stream, format="svg")
            svgs[name] = stream.getvalue()
        if name != "county-count" and not name.startswith(("brand-share-", "socioeconomic-")):
            (assets / f"{name}.svg").write_text(svgs[name], encoding="utf-8")

    fields = ["county", "population", "registrations", "rate", "leading_make"]
    counties = scope["county_summary"][fields].sort_values("county").to_dict("records")
    count_colors = county_colors(svgs["county-count"])
    assert set(count_colors) == set(county_colors(svgs["county-map"])) == {row["county"] for row in counties}
    heat_data = heat_data.loc[~heat_data["brand"].isin(HIDDEN_HEATMAP_BRANDS)]
    data = {
        "counties": counties,
        "models": scope["model_counts"].to_dict("records"),
        "countColors": count_colors,
        "regressionOptions": regression_options,
        "marketCategories": list(MARKET_COLORS),
        "minCountyRegistrations": int(scope["MIN_COUNTY_REGISTRATIONS"]),
        "brandShare": heat_data[["county", "brand", "registrations", "total", "share", "difference_pp"]].to_dict("records"),
        "growth": growth[["county", "registrations", "population", "rate", "growth", "category"]].to_dict("records"),
        "svg": {name: svg for name, svg in svgs.items()
                if name.startswith(("county-map", "brand-share", "county-growth", "socioeconomic"))},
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
    growth = scope["county_growth"].assign(category=market_categories(scope["county_growth"]))
    regression, options = socioeconomic_charts(root, scope["style"])
    heat_data = brand_share_data(scope)
    charts = {**build_charts(scope, growth, heat_data), **regression}
    if args.specs_dir:
        args.specs_dir.mkdir(parents=True, exist_ok=True)
        for name, chart in charts.items():
            chart.save(args.specs_dir / f"{name}.json")
        if not args.rendered_dir:
            return
    assets = root / "website" / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    write_website_assets(scope, charts, assets, args.rendered_dir, growth, heat_data, options)


if __name__ == "__main__":
    main()
