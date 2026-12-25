"""Combine field-of-view traces with open vectors in the scene's metric grid."""

import csv
import itertools
import json
import math
from pathlib import Path

import numpy as np
import rasterio as rio
import shapely as sh
from prepare import CLEAR, HEIGHT_TILES, WINDOW
from pyproj import Transformer
from rasterio.windows import Window

C, S = math.cos(math.radians(22)), math.sin(math.radians(22))
BOUNDS = sh.box(-6144, -4608, 8192, 3584)
DISTRICT = sh.box(-4600, -1450, 5500, 500)
UTM = Transformer.from_crs(4326, 32644, always_xy=True).transform


def proj(lon, lat):
    x, y = (np.array(lon) - 80.362) * 110710, (5.9735 - np.array(lat)) * 110586
    return C * x + S * y, C * y - S * x


def ll(x, z):
    return 80.362 + (C * x - S * z) / 110710, 5.9735 - (S * x + C * z) / 110586


def project(p):
    return sh.transform(p, proj, interleaved=False)


def pairs(r):
    return np.reshape(r, (-1, 2))


def poly(r):
    return sh.Polygon(pairs(r))


def compact(coords, scale=1):
    return np.rint(np.asarray(coords) * scale).astype(int).reshape(-1).tolist()


def parts(p, minimum=4):
    if p.is_empty or p.area < minimum:
        return
    if p.geom_type == "Polygon":
        yield p
    else:
        for q in sh.get_parts(p):
            if q.geom_type in ("MultiPolygon", "GeometryCollection", "Polygon"):
                yield from parts(q, minimum)


def rings(geometry, tol=0.65):
    # Quantize only once and repair any thin necks that close on rounding.
    cleaned = sh.set_precision(sh.make_valid(geometry).simplify(tol), 1)
    return [compact(p.exterior.coords) for p in parts(cleaned)]


def osm_areas(records, name, clip=BOUNDS):
    for line in records[name]:
        if len(line) > 3:
            p = project(sh.Polygon(line))
            if p.intersects(clip):
                yield from parts(sh.make_valid(p).intersection(clip))


def detail_layers(m, records):
    traces = json.loads(Path(__file__).with_name("traces.json").read_text())
    cross = np.array([v for group in traces["shore"].values() for v in group]).reshape(-1, 3)
    coast = cross[:, :2]
    base = pairs(m["land"][0])
    # Keep the outline outside the observed strip. Preserve the island overview.
    i, j = (np.argmax(base[:, 0] >= x) for x in [coast[0, 0], coast[-1, 0] + 1])
    main = sh.Polygon(np.concatenate((base[:i], coast, base[j:])))
    assert main.is_valid, sh.is_valid_reason(main)
    islets = [
        p
        for p in osm_areas(records, "islet", DISTRICT)
        if not main.covers(p.representative_point())
    ]
    sea_walls = [
        *osm_areas(records, "breakwater", DISTRICT),
        *map(poly, traces["jetties"]),
    ]
    # Lagoon water and its islands must survive even where a river meets the ocean.
    lakes = [project(p).intersection(BOUNDS) for p in records["lake"]]
    rivers = sh.union_all(
        [
            *map(poly, m["water"]),
            *lakes,
            *map(poly, traces["channels"]),
        ]
    ).difference(sh.union_all(sea_walls))
    land = sh.union_all([main, *islets, *map(poly, m["land"][1:]), *sea_walls])
    m["land"] = sorted(rings(land, 0.45), key=lambda r: -poly(r).area)
    m["water"] = rings(rivers, 1)
    holes = [sh.Polygon(h) for p in parts(rivers) for h in p.interiors]
    m["lakeIslands"] = rings(sh.union_all(holes))
    m["walls"] = rings(sh.union_all(sea_walls))
    # The inland edge is independent of the waterline. Zero width means no sand.
    strand = []
    for (x, z, w), (u, v, h) in itertools.pairwise(cross):
        if (w or h) and u > x:
            strand.append(sh.Polygon([(x, z), (x, z - w), (u, v - h), (u, v)]))
    outer = sh.union_all([sh.make_valid(poly(r)) for r in m["beach"]])
    strand.append(outer.difference(sh.box(coast[0, 0], -700, coast[-1, 0], 800)))
    # Surface rock platforms, stone revetments and the rocky edge of Devil's Island.
    rock = [*map(poly, traces["platforms"]), *sea_walls]
    rock.extend(p for p in osm_areas(records, "bare_rock", DISTRICT))
    for start, end, width in traces["rockyMargins"]:
        segment = sh.LineString(coast).intersection(sh.box(start, -600, end, 600))
        rock.append(segment.buffer(width * 0.62, quad_segs=3))
    landing = poly(traces["isletStrand"])
    ledge = poly(traces["isletLedge"])
    for p in islets:
        # A pocket of sand interrupts the rocky rim at the submerged bar.
        rock.append(p.boundary.buffer(3.2).difference(landing))
        rock.append(p.intersection(ledge))
        strand.append(p.intersection(landing))
    rocks = sh.union_all(rock)
    m["rocks"] = rings(rocks, 0.85)
    m["exposed"] = rings(rocks.intersection(sh.union_all([poly(r) for r in traces["exposed"]])))
    # Holes in a ring of rock (e.g. the wooded headland) must remain green.
    m["rockHoles"] = rings(sh.union_all([sh.Polygon(h) for p in parts(rocks) for h in p.interiors]))
    m["beach"] = rings(sh.union_all(strand).difference(rocks).difference(rivers))
    m["banks"] = traces["banks"]
    m["shoals"] = traces["shoals"]
    m["groves"] = traces["groves"]
    pools = list(osm_areas(records, "pool", DISTRICT))
    for x, z, w, h, angle in traces["pools"]:
        p = sh.affinity.rotate(sh.box(x - w / 2, z - h / 2, x + w / 2, z + h / 2), angle)
        if all(p.distance(q) > 0 for q in pools):
            pools.append(p)
    m["pools"] = rings(sh.union_all(pools))
    m["paths"] = traces["access"]
    for coords, kind in records["road"]:
        if kind not in (
            "path",
            "pedestrian",
            "footway",
            "steps",
            "service",
            "track",
            "cycleway",
        ):
            continue
        p = project(sh.LineString(coords)).intersection(DISTRICT)
        for q in sh.get_parts(p):
            if q.geom_type == "LineString" and q.length > 4:
                m["paths"].append(
                    [
                        3 if kind in ("service", "track") else 2,
                        *compact(q.simplify(1).coords),
                    ]
                )
    return traces


def heights(folder, footprints):
    """Sample height only with a positive building-presence prediction (OB Temporal)."""
    centers = sh.get_coordinates(sh.point_on_surface(footprints))
    x, y = UTM(*ll(*centers.T))
    result = np.zeros(len(x))
    for name in HEIGHT_TILES:
        with rio.open(folder / name) as src:
            col, row = (~src.transform) * (x, y)
            # Sample a 3 x 3 neighbourhood at 1 m spacing around an interior point.
            keep = np.flatnonzero(
                (row > 2) & (row < src.height - 2) & (col > 2) & (col < src.width - 2)
            )
            if not keep.size:
                continue
            r, c = row[keep].astype(int), col[keep].astype(int)
            win = Window.from_slices((r.min() - 2, r.max() + 3), (c.min() - 2, c.max() + 3))
            pred = src.read([2, 3], window=win)
            dr, dc = np.mgrid[-2:3:2, -2:3:2].reshape(2, 9)
            h, presence = pred[:, r[:, None] - win.row_off + dr, c[:, None] - win.col_off + dc]
            good = (presence >= 0.55) & (h >= 2.5) & (h <= 48)
            ids = good.sum(axis=1) >= 3
            result[keep[ids]] = np.nanmedian(np.where(good[ids], h[ids], np.nan), axis=1)
    return result


def roof_spectra(folder, footprints):
    """Use only colours that recur in pixels mostly covered by one building."""
    # Work in UTM to test the area of each 10 m Sentinel pixel against
    # the complete footprint, including non-rectangular sections.
    polys = sh.transform(footprints, lambda x, z: UTM(*ll(x, z)), interleaved=False)
    cols, rows, ids = [], [], []
    for i, (x0, y0, x1, y1) in enumerate(sh.bounds(polys)):
        for u in range(int((x0 - WINDOW[0]) / 10), int((x1 - WINDOW[0]) / 10) + 1):
            for v in range(int((WINDOW[3] - y1) / 10), int((WINDOW[3] - y0) / 10) + 1):
                ids.append(i)
                cols.append(u)
                rows.append(v)
    ids, cols, rows = map(np.array, (ids, cols, rows))
    x, y = WINDOW[0] + 10 * cols + 5, WINDOW[3] - 10 * rows - 5
    use = sh.contains_xy(polys[ids], x, y)
    ids, cols, rows, x, y = (a[use] for a in (ids, cols, rows, x, y))
    area = sh.area(sh.intersection(polys[ids], sh.box(x - 5, y - 5, x + 5, y + 5)))
    # Limit mixed pixels. Give much more weight to full roof pixels.
    select = area >= 59
    ids, cols, rows, area = (a[select] for a in (ids, cols, rows, area))
    n = len(polys)

    def observe(key):
        def band(name, step=1):
            data = np.load(folder / "optical" / f"{key}_{name}.npy", mmap_mode="r")
            return data[0, rows // step, cols // step].astype(float)

        valid = np.isin(band("scl", 2), [4, 5, 7])
        wt = valid * (area / 100) ** 3
        norm = np.maximum(1e-8, np.bincount(ids, wt, minlength=n))

        def mean(b):
            return np.bincount(ids, band(b) * wt, minlength=n) / norm

        r, g, b, nir = (mean(k) for k in ("red", "green", "blue", "nir"))
        vegetation = (nir - r) / np.maximum(1, nir + r)
        red = (r > 910) & (r > 1.17 * g) & (r > 1.29 * b) & (vegetation < 0.44)
        blue = (b > 1060) & (b > 1.13 * r) & (b > 1.035 * g)
        gray = (
            (b > 690)
            & (r > 710)
            & (g > 730)
            & (np.maximum.reduce([r, g, b]) < 1.24 * np.minimum.reduce([r, g, b]))
            & (vegetation < 0.27)
        )
        bright = gray & (b > 1630)
        return np.array([red, blue, gray, bright, r])

    # These are broad material hints, not a reconstruction of surface RGB.
    # Require agreement on at least two of the three clear dates.
    red, blue, gray, bright, r = np.stack([observe(key) for key in CLEAR]).sum(axis=0)
    color = np.full(n, -1)
    color[gray >= 2] = 3
    color[bright >= 2] = 5
    color[red >= 2] = 1
    color[(red >= 2) & (r > 5100)] = 0
    color[blue >= 2] = 4
    return color


def covered_roofs(traces, folder):
    """Keep ambiguous footprints in the database, show the observed vegetation above them."""
    ids, x, z = np.array(traces["occluded"]).T
    u, v = UTM(*ll(x, z))
    col = ((u - WINDOW[0]) / 10).astype(int)
    row = ((WINDOW[3] - v) / 10).astype(int)
    plant = np.ones(len(ids), dtype=bool)
    for key in CLEAR:

        def band(name, step=1, key=key):
            a = np.load(folder / "optical" / f"{key}_{name}.npy", mmap_mode="r")
            return a[0, row // step, col // step].astype(float)

        red, nir = band("red"), band("nir")
        plant &= (band("scl", 2) == 4) & (nir - red > 0.75 * (nir + red))
    return dict(zip(ids[plant], zip(x[plant], z[plant])))


def buildings(m, records, folder, traces):
    # Priority: OSM, visually checked additions, then confident non-overlapping OB polygons.
    candidates = []
    covered = covered_roofs(traces, folder)
    for coords, levels, height, shape, way_id in records["house"]:
        if len(coords) < 4:
            continue
        p = project(sh.Polygon(coords))
        if not DISTRICT.contains(p.centroid):
            continue
        h = float(height) if height and height.replace(".", "", 1).isdigit() else 0
        if not h and levels and levels.isdigit():
            h = int(levels) * 3.2 + (0.25 if shape == "flat" else 1.5)
        under = way_id in covered and p.centroid.distance(sh.Point(covered[way_id])) < 2
        candidates.append((p, 128 if under and not h else 0, h, 5 if shape == "flat" else None))
    for color, *r in traces["addedRoofs"]:
        candidates.append((poly(r), 2, 0, color))
    with (folder / "buildings.csv").open() as f:
        rows = [r for r in csv.DictReader(f) if float(r["confidence"]) >= 0.75]
    rows.sort(key=lambda r: -float(r["confidence"]))
    for r in rows:
        x, z = proj(float(r["longitude"]), float(r["latitude"]))
        if -4600 < x < 5500 and -1450 < z < 500:
            candidates.append((project(sh.from_wkt(r["geometry"])), 1, 0, None))
    # Screen out paths, track beds, swimming pools and overlapping detections.
    blocked = [poly(p) for key in ["pools", "water", "rocks", "beach"] for p in m[key]]
    for row in m["road"] + m["rail"]:
        blocked.append(sh.LineString(pairs(row[1:])).buffer([2.15, 1.32, 2, 4.25][row[0]]))
    obstacles = sh.STRtree(blocked)
    main = poly(m["land"][0])
    water = sh.union_all([poly(p) for p in m["water"]])
    sh.prepare(water)
    sh.prepare(main)
    cells = {}
    kept = []
    for p, source, h, color in candidates:
        if p.area < (24 if source == 1 else 12) or p.area > 6500:
            continue
        p = sh.set_precision(sh.make_valid(p).simplify(0.55), 0.5)
        if p.is_empty or p.geom_type != "Polygon" or not main.covers(p):
            continue
        slots = obstacles.query(p, "intersects")
        if any(p.intersection(blocked[j]).area > 0.07 * p.area for j in slots):
            continue
        if water.intersects(p):
            # A few overhanging predicted roof corners reach beyond a
            # simplified bank. Keep the walls on its landward side.
            p = sh.set_precision(p.difference(water.buffer(0.55)), 0.5)
            if p.geom_type != "Polygon" or p.area < 12 or water.intersects(p):
                continue
        a, b, c, d = (math.floor(v / 32) for v in p.bounds)
        keys = [(x, z) for x in range(a, c + 1) for z in range(b, d + 1)]
        adjacent = {j for key in keys for j in cells.get(key, [])}
        if any(
            p.intersects(kept[j][0])
            and p.intersection(kept[j][0]).area > 0.025 * min(p.area, kept[j][0].area)
            for j in adjacent
        ):
            continue
        for key in keys:
            cells.setdefault(key, []).append(len(kept))
        kept.append((p, source, h, color))
    footprints = [p for p, *_ in kept]
    predicted = heights(folder, footprints)
    spectra = roof_spectra(folder, footprints)
    centers = sh.get_coordinates(sh.centroid(footprints))
    hints = {}
    for x, z, color in traces["roofHints"]:
        ds = np.hypot(*(centers - [x, z]).T)
        j = ds.argmin()
        if ds[j] < 9:
            hints[j] = color
    # Second pass along the beach and both sides of the A2. Require
    # centroid alignment so an obsolete hint cannot jump to the next lot.
    for x, z, color in traces["reviewedRoofs"]:
        ds = np.hypot(*(centers - [x, z]).T)
        j = ds.argmin()
        if ds[j] < 1:
            hints[j] = color
    # A couple of tanks and a lattice mast were also picked up as tall
    # buildings. Keep their footprints as ground masks only, and use the
    # OSM point or structure type to render the appropriate silhouette.
    m["towers"] = []
    for location in traces["towers"]:
        tower = dict(location)
        ds = np.hypot(*(centers - [tower["x"], tower["z"]]).T)
        j = int(ds.argmin())
        if ds[j] < 7 and max(kept[j][2], predicted[j]) > 18:
            tower["building"] = j
            tower["height"] = float(kept[j][2] or predicted[j])
            if "roof" in tower:
                hints[j] = tower["roof"]
        m["towers"].append(tower)
    # Source flag encodes footprint (0 OSM / 1 OB / 2 visual) and height
    # (0 inferred / 4 Open Buildings Temporal / 8 OSM). Roof tone is
    # tagged separately: Sentinel-2 (16), traced (32), OSM flat roof (64).
    m["buildings"] = []
    for i, (p, source, osm_h, color) in enumerate(kept):
        h = osm_h or predicted[i] or (7.5 if p.area > 275 else 4.5)
        src = source + (8 if osm_h else 4 if predicted[i] else 0)
        x, z = centers[i]
        # A specific OSM roof shape wins. Where the old reference is
        # ambiguous, accept a repeated colour in newer clear imagery.
        if source == 0 and color is not None:
            src |= 64
        elif spectra[i] >= 0 and (spectra[i] != 3 or (i not in hints and color is None)):
            color = int(spectra[i])
            src |= 16
        elif i in hints or color is not None:
            color = hints.get(i, color)
            src |= 32
        if color is None:
            # Unknown roofs follow local materials, fixed at each footprint across rebuilds.
            choice = (round(x * 2) * 197 + round(z * 2) * 337) % 100
            if h >= 9:
                color = 5 if choice < 76 else 3
            else:
                color = int(np.searchsorted([25, 55, 75, 85, 89], choice, side="right"))
        m["buildings"].append([round(h * 10), color, src, *compact(p.exterior.coords[:-1], 2)])
