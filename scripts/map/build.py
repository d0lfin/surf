"""Rebuild one-off static layers. Input files are described in docs/GEOGRAPHY.md."""

import argparse
import gzip
import json
import math
from pathlib import Path

import numpy as np
import shapely as sh
from extract import read_osm
from scipy.ndimage import gaussian_filter, map_coordinates
from shapely import LineString, MultiLineString, Polygon, box

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "data", type=Path, help="Directory with lk.osm.pbf, gmrt.txt and *.hgt.gz"
)
parser.add_argument(
    "--out", type=Path, default=Path(__file__).resolve().parents[2] / "data" / "map"
)
args = parser.parse_args()
src, out = args.data, args.out
out.mkdir(exist_ok=True, parents=True)
with (src / "gmrt.txt").open() as grid:
    meta = dict(grid.readline().lower().split() for _ in range(6))
    z = np.loadtxt(grid)[::-1]
if z.shape != (int(meta["nrows"]), int(meta["ncols"])) or np.any(
    z == float(meta["nodata_value"])
):
    raise ValueError("Incomplete depth data in gmrt.txt")
D = read_osm(src / "lk.osm.pbf")
A = math.radians(22)
c, s = math.cos(A), math.sin(A)


def proj(lon, lat):
    x, y = (np.array(lon) - 80.362) * 110710, (5.9735 - np.array(lat)) * 110586
    return c * x + s * y, c * y - s * x


def ll(x, y):
    return (80.362 + (c * x - s * y) / 110710, 5.9735 - (s * x + c * y) / 110586)


def compact(coords, scale=1):
    return np.rint(np.array(coords) * scale).astype(int).reshape(-1).tolist()


def dump(path, d):
    with (out / path).open("w") as f:
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))


lines = sorted(
    sh.line_merge(MultiLineString(D["coast"])).geoms, key=lambda t: -t.length
)
polys = [
    sh.make_valid(Polygon(l))
    for l in lines
    if l.is_closed and (l.bounds[0] >= 79.465 or l.length > 2)
]
print(len(polys), [p.geom_type for p in polys[:4]])
# Entire island and its offshore islets.
rings = []
for p in polys:
    if p.area < 0.0000008:
        continue
    for g in sh.get_parts(p):
        if g.geom_type == "Polygon":
            rings.append(compact(g.simplify(0.00022).exterior.coords, 1e5))
print(len(rings), sum(len(r) for r in rings))
dump("island.json", {"scale": 100000, "rings": rings})
# Keep only the Ahangama district, in the same east/south projection as src/geo.js
B = box(-6144, -4608, 8192, 3584)
C = box(-5300, -3200, 6500, 1024)
G = box(-4200, -1400, 5800, 550)


def polygons(p, b=B, tol=2):
    if not p.intersects(b):
        return []
    parts = sh.get_parts(sh.make_valid(p).intersection(b))
    return [
        compact(q.simplify(tol).exterior.coords)
        for q in parts
        if q.geom_type == "Polygon" and q.area > 18
    ]


shore = [
    r
    for p in polys
    if p.bounds[1] < 6.3 and p.bounds[0] < 80.6 and p.bounds[2] > 80.1
    for r in polygons(sh.transform(p, proj, interleaved=False))
]
m = {"bounds": list(map(int, B.bounds)), "land": shore}
for name, keys in [
    ("water", ["water", "basin"]),
    ("beach", ["beach", "sand"]),
    ("field", ["farmland", "orchard", "meadow", "grassland"]),
    ("rocks", ["rock", "bare_rock"]),
]:
    m[name] = [
        r
        for k in keys
        for path in D[k]
        if len(path) > 3
        for r in polygons(sh.transform(Polygon(path), proj, interleaved=False))
    ]
for k in ("road", "rail"):
    result = []
    for row in D[k]:
        if k == "rail":
            p = row
            w = 0
        else:
            p, kind = row
            if kind in [
                "footway",
                "path",
                "pedestrian",
                "steps",
                "track",
                "service",
                "cycleway",
                "construction",
            ]:
                continue
            w = (
                3
                if kind in ["primary", "secondary", "trunk"]
                else (2 if kind in ["tertiary", "unclassified"] else 1)
            )
        line = sh.transform(LineString(p), proj, interleaved=False).intersection(C)
        for g in sh.get_parts(line):
            if g.length > 10 and g.geom_type == "LineString":
                result.append([w] + compact(g.simplify(1 if w == 3 else 3).coords))
    m[k] = result
m["houses"] = []
for path, levels in D["house"]:
    if len(path) < 4 or not (80.32 < path[0][0] < 80.424 and path[0][1] < 6.001):
        continue
    p = sh.transform(Polygon(path), proj, interleaved=False)
    if not G.contains(p.centroid) or p.area < 16 or p.area > 2100:
        continue
    rect = p.minimum_rotated_rectangle
    if rect.geom_type != "Polygon":
        continue
    coords = np.array(rect.exterior.coords)
    a, b = coords[1] - coords[0]
    ang = math.degrees(math.atan2(b, a))
    w, h = [round(np.linalg.norm(d)) for d in np.diff(coords, axis=0)[:2]]
    m["houses"].append(
        [
            round(rect.centroid.x),
            round(rect.centroid.y),
            w,
            h,
            round(ang) % 180,
            int(levels) if levels and levels.isdigit() else 0,
        ]
    )
print({k: len(v) for k, v in m.items()})
dump("local.json", m)


# Terrain samples are numerical data, in row-major order. Grid coordinates refer
# to sample centres. Do not treat GMRT's gridding interval as sounding accuracy.
def dem(lons, lats):
    out = np.zeros(lons.shape)
    for la in range(5, 10):
        for lo in range(79, 82):
            indices = np.where(
                (lons >= lo) & (lons < lo + 1) & (lats >= la) & (lats < la + 1)
            )
            t = src / f"N{la:02d}E{lo:03d}.hgt.gz"
            if not indices[0].size or (la, lo) == (5, 79):
                continue
            with gzip.open(t, "rb") as f:
                mat = np.frombuffer(f.read(), dtype=">i2").reshape((3601, 3601))
            out[indices] = map_coordinates(
                mat,
                [(1 - (lats[indices] - la)) * 3600, (lons[indices] - lo) * 3600],
                order=1,
            )
    return out.clip(0, 2800)


glon, glat = np.meshgrid(np.linspace(79.4, 82.1, 541), np.linspace(10, 5.8, 841))
h = dem(glon, glat)
np.rint(np.sqrt(h) * 4.85).astype(np.uint8).tofile(out / "relief.bin")
u, v = np.meshgrid(np.linspace(-6144, 8192, 449), np.linspace(-4608, 3584, 257))
lon, lat = ll(u, v)
d = gaussian_filter(dem(lon, lat), 1.25)
np.rint(d * 3).clip(0, 255).astype(np.uint8).tofile(out / "hills.bin")
# Bathymetry sample grid, depth in decimetres, north to south.
cell = float(meta["cellsize"])
bath = map_coordinates(
    z,
    [
        (lat - float(meta["yllcorner"])) / cell - 0.5,
        (lon - float(meta["xllcorner"])) / cell - 0.5,
    ],
    order=1,
    mode="nearest",
)
np.rint(-bath * 10).clip(0, 255).astype(np.uint8).tofile(out / "depth.bin")
print("bounds", lon.min(), lat.min(), lon.max(), lat.max())
