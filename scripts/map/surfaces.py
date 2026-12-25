"""Reproject satellite observations and generate the small static viewer layers."""

import gzip
import json
import warnings
from pathlib import Path

import numpy as np
import rasterio as rio
import shapely as sh
from layout import UTM, ll, pairs, poly, proj
from PIL import Image
from prepare import ARCHIVE, CLEAR, PARTIAL, WINDOW
from pyproj import Transformer
from rasterio.features import rasterize
from scipy.ndimage import (
    distance_transform_edt,
    gaussian_filter,
    map_coordinates,
    maximum_filter,
    uniform_filter,
)


# Heights and distances use the same local metres as src/geo.js. Images have
# their first row at z_min. The +0.5 correction refers to pixel centres.
class Grid:
    def __init__(self, x, z, step, width, height):
        self.x, self.z, self.step, self.w, self.h = x, z, step, width, height
        self.transform = rio.Affine(step, 0, x, 0, step, z)

    def xy(self, col, row):
        return self.x + (col + 0.5) * self.step, self.z + (row + 0.5) * self.step

    def pixels(self):
        return np.meshgrid(*self.xy(np.arange(self.w), np.arange(self.h)))

    def sample(self, arr, x, z):
        return arr[
            np.clip(((z - self.z) / self.step).astype(int), 0, self.h - 1),
            np.clip(((x - self.x) / self.step).astype(int), 0, self.w - 1),
        ]

    def paint(self, shapes, all_touched=False):
        return rasterize(
            shapes,
            (self.h, self.w),
            transform=self.transform,
            all_touched=all_touched,
            dtype=np.uint8,
        )


COVER = Grid(-6144, -4608, 8, 1792, 1024)
EDGE = Grid(-4608, -480, 1.5, 7166, 640)
GROVES = Grid(-4590, -1410, 1.5, 6720, 1260)
PHOTO = Grid(-4800, -1600, 10, 1100, 270)


def emit(path, array):
    path.write_bytes(gzip.compress(array.tobytes(), compresslevel=9, mtime=0))


def mask(m, grid, *layers, all_touched=False):
    return grid.paint([(poly(p), val) for layer, val in layers for p in m[layer]], all_touched)


def dry(m, grid):
    return mask(m, grid, ("land", 1), ("water", 0), ("lakeIslands", 1))


def nearshore(m, out):
    # Signed 25 cm units, not an assertion of 25 cm positional accuracy.
    land = dry(m, EDGE)
    side = distance_transform_edt(1 - land) - distance_transform_edt(land)
    sdf = np.clip(np.rint(128 + (side - 0.5 * np.sign(side)) * 4 * EDGE.step), 0, 255)
    # Positive bed values also describe a submerged sandy bar. Only the
    # distance channel determines the waterline.
    sand = mask(m, EDGE, ("beach", 1))
    shoal = mask(m, EDGE, ("shoals", 1))
    rock = mask(m, EDGE, ("rocks", 1), ("rockHoles", 0))
    # The submerged spit has a diffuse optical edge. Allow the rocky
    # apron to interrupt it at the tip of the island.
    bottom = np.maximum(sand, gaussian_filter(shoal.astype(float), 3.25))
    material = gaussian_filter((bottom * (1 - rock) - rock) * 127, 0.59)
    # Narrow gardens, roof aprons and lanes are lost if downsampled into
    # an 8 m optical pixel. Keep two extra channels at the coast.
    garden = mask(m, EDGE, ("groves", 1))
    use = [(poly(p), 90) for p in m["field"]]
    use += [
        (sh.Polygon(pairs(r) / 2).buffer(1.7), 120) for _, _, f, *r in m["buildings"] if not f & 128
    ]
    use += [(poly(p).buffer(1.15), 120) for p in m["pools"]]
    use += [(sh.LineString(pairs(p[1:])).buffer(p[0] / 2), 175) for p in m["paths"]]
    use += [
        (
            sh.LineString(pairs(p[1:])).buffer([2.4, 1.65, 2.8, 5.3][p[0]]),
            [250, 198, 227, 250][p[0]],
        )
        for p in m["road"] + m["rail"]
    ]
    # Subpixel coverage preserves the angle of narrow access roads instead
    # of quantizing both verges to a sequence of 1.5 m steps.
    sub = Grid(EDGE.x, EDGE.z, EDGE.step / 3, EDGE.w * 3, EDGE.h * 3)
    paving = sub.paint(use).reshape(EDGE.h, 3, EDGE.w, 3)
    paving = np.rint(paving.mean(axis=(1, 3), dtype=np.float32))
    shade = gaussian_filter(garden.astype(float), 1.05)
    edge = np.stack((sdf, np.rint(128 + material), paving, np.rint(shade * 255)), axis=2).astype(
        np.uint8
    )
    # Two overlapping strips stay below the WebGL 2 minimum texture size.
    emit(out / "edge.bin", np.concatenate((edge[:, :3584], edge[:, -3584:])))


def satellite(folder, grid):
    easting, northing = UTM(*ll(*grid.pixels()))
    col, row = easting - WINDOW[0], WINDOW[3] - northing

    def band(key, name):
        data = np.load(folder / "optical" / f"{key}_{name}.npy")
        step = 20 if name == "scl" else 10
        indices = [row / step - 0.5, col / step - 0.5]
        return np.stack(
            [map_coordinates(c, indices, order=int(name != "scl")) for c in data],
            axis=-1,
        )

    return band


def whitewater(folder, land, sheltered):
    """Estimate a broad foam pattern from clear passes for the regional view."""
    # Keep the 8 m output aligned to COVER. Sample only the coastal part
    # of each 10 m true-colour image, including a margin for smoothing.
    strip = Grid(-4800, -800, 8, 1375, 225)
    i, j = (strip.x - COVER.x) // 8, (strip.z - COVER.z) // 8
    crop = np.s_[j : j + strip.h, i : i + strip.w]
    ocean = (distance_transform_edt(~land[crop]) > 1) & (sheltered[crop] < 0.12)
    read = satellite(folder, strip)
    samples = []
    for key in [*CLEAR, *ARCHIVE]:
        rgb = read(key, "visual").astype(np.float32)
        clear = np.isin(read(key, "scl")[:, :, 0], [4, 5, 6, 7])
        bright = np.clip((rgb.min(axis=2) - 103) / 77, 0, 1)
        neutral = np.clip((135 - np.ptp(rgb, axis=2)) / 70, 0, 1)
        # A crest moves between exposures. Its neighbourhood is more
        # informative than a single bright pixel, particularly alongshore.
        sigma = (1.6, 2.4)
        support = gaussian_filter(clear.astype(np.float32), sigma)
        score = gaussian_filter(bright * neutral * clear * ocean, sigma)
        samples.append(np.where(support > 0.65, score / np.maximum(support, 0.65), np.nan))
    # Omit each location's most and least reflective pass. This suppresses
    # isolated glint and keeps individual wave fronts out of the texture.
    stack = np.stack(samples)
    count = np.isfinite(stack).sum(axis=0)
    low = np.nanmin(stack, axis=0, initial=1)
    high = np.nanmax(stack, axis=0, initial=0)
    mean = (np.nansum(stack, axis=0) - low - high) / np.maximum(1, count - 2)
    signal = np.zeros(land.shape, dtype=np.float32)
    signal[crop] = np.where(ocean & (count >= 3), np.clip(mean / 0.42, 0, 1), 0)
    return signal


def optical(m, folder, out):
    read = satellite(folder, COVER)
    ndvis, luminance, green_water = [], [], []
    for key in CLEAR:
        # The Earth Search COGs used here have boa_offset_applied=true.
        r, g, b, nir = (
            read(key, k)[:, :, 0].astype(np.float32) for k in ("red", "green", "blue", "nir")
        )
        valid = np.isin(read(key, "scl")[:, :, 0], [4, 5, 6, 7])
        ndvis.append(np.where(valid & (nir + r > 0), (nir - r) / np.maximum(1, nir + r), np.nan))
        luminance.append(np.where(valid, (0.25 * r + 0.6 * g + 0.15 * b) / 1500, np.nan))
        # Near-infrared helps reject bright foam. Avoid making a passing crest
        # permanent by using the lower envelope of different sea states.
        green_water.append(
            np.where(valid & (g > 0) & (r < 1550) & (nir < 1300), g - 0.75 * nir, np.nan)
        )
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", "All-NaN .* encountered")
        veg = np.nanmedian(ndvis, axis=0)
        bright = np.nanmedian(luminance, axis=0)
        clarity = np.nanmin(green_water, axis=0)
    missing = np.isnan(veg)
    loc = distance_transform_edt(missing, return_distances=False, return_indices=True)
    for arr in (veg, bright):
        arr[missing] = arr[tuple(loc[:, missing])]
    dryland = dry(m, COVER).astype(bool)
    # Ignore inland pixels, clouds, and transient deep-water glint.
    visible = np.isfinite(clarity) & ~dryland
    clarity = np.where(visible, np.clip((clarity - 265) / 970, 0, 1), 0)
    water = gaussian_filter(clarity, 0.76) / np.maximum(
        0.001, gaussian_filter(visible.astype(float), 0.76)
    )
    banks = COVER.paint(
        [(sh.LineString(pairs(path)).buffer(width * 0.5), 1) for width, *path in m["banks"]]
    )
    water *= 1 - 0.65 * gaussian_filter(banks.astype(float), 0.76)
    water *= np.clip(1 - distance_transform_edt(~dryland) * 8 / 620, 0, 1)
    lagoon = mask(m, COVER, ("water", 1), ("lakeIslands", 0), all_touched=True)
    sheltered = gaussian_filter(maximum_filter(lagoon, 3).astype(float), 1.45)
    # Land and sea use G for different quantities. The real coastline
    # separates the terrestrial brightness and whitewater samples.
    landuse = np.where(dryland, np.clip((veg - 0.09) / 0.74, 0, 1), 0)
    light = np.where(dryland, np.clip(bright, 0, 1), whitewater(folder, dryland, sheltered))
    channels = [landuse, light, water, sheltered]
    cover = np.stack([np.rint(c * 63) * 4 for c in channels], axis=-1).astype(np.uint8)
    emit(out / "cover.bin", cover)
    return veg


def vegetation(m, folder, out, veg):
    # Candidate tree tops from the Meta/WRI height surface. Reject through
    # vegetation loss, roofs, paths, active beach, rails and open water.
    grid = GROVES
    xform = Transformer.from_crs(4326, 3857, always_xy=True).transform
    chm = np.zeros((grid.h, grid.w), np.float32)
    ndvi = np.zeros_like(chm)
    with rio.open(folder / "chm.tif") as reader:
        source = reader.read(1)
        for start in range(0, grid.h, 120):
            sl = slice(start, min(start + 120, grid.h))
            col, row = np.meshgrid(np.arange(grid.w), np.arange(sl.start, sl.stop))
            x, z = grid.xy(col, row)
            u, v = (~reader.transform) * xform(*ll(x, z))
            chm[sl] = map_coordinates(source, [v - 0.5, u - 0.5], order=1, output=np.float32)
            ndvi[sl] = COVER.sample(veg, x, z)
    built = [(sh.Polygon(pairs(r) / 2), 1) for _, _, f, *r in m["buildings"] if not f & 128]
    for tower in m["towers"]:
        if "building" not in tower:
            built.append((sh.Point(tower["x"], tower["z"]).buffer(2.5), 1))
    roads = [
        (sh.LineString(pairs(r[1:])).buffer([2.65, 1.8, 3.2, 5.2][r[0]]), 1)
        for r in m["road"] + m["rail"]
    ]
    paths = [(sh.LineString(pairs(r[1:])).buffer(r[0] / 2), 1) for r in m["paths"]]
    blocked = grid.paint(built + roads + paths, all_touched=True)
    open_ground = maximum_filter(blocked, 3) == 0
    no_trees = mask(
        m,
        grid,
        ("beach", 1),
        ("rocks", 1),
        ("rockHoles", 0),
        ("pools", 1),
        ("walls", 1),
    )
    mapped = mask(m, grid, ("groves", 1)) == 1
    # Leave a one-cell margin for half-metre quantization. A trunk on the
    # very last green cell can otherwise round into a pool or across a bank.
    unsuitable = maximum_filter(no_trees | (1 - dry(m, grid)), 3)
    green = open_ground & (unsuitable == 0) & ((ndvi > 0.145) | mapped)
    # The low sun and overlapping crowns can merge local maxima. A slight
    # deterministic tie-breaker selects a single sample on each level patch.
    smoothed = gaussian_filter(chm, 0.75)
    rng = np.random.default_rng(20261130)
    peaks = np.where(green, smoothed + rng.uniform(0, 0.12, smoothed.shape), 0)
    summit = green & (peaks == maximum_filter(peaks, 5)) & (chm >= 3)
    # Infill where the coarser 2026 optical canopy remains green but the
    # older height survey has gaps. Mark these separately, never on roofs,
    # paths, sports fields or in the active swash zone.
    rank = rng.random(green.shape, dtype=np.float32)
    gardens = green & (maximum_filter(summit, 7) == 0) & ((ndvi >= 0.30) | mapped)
    gardens &= mask(m, grid, ("field", 1)) == 0
    fill = gardens & (rank == np.where(mapped, maximum_filter(rank, 3), maximum_filter(rank, 5)))
    row, col = np.nonzero(summit | fill)
    x, z = grid.xy(col, row)
    # Limit the far inland instances. The continuous optical layer covers
    # the whole district, including the rest of Koggala Lake.
    extra = fill[row, col]
    h = np.clip(chm[row, col], 3, 29)
    h[extra] = 1.5 + 6 * ndvi[row[extra], col[extra]] + 3.2 * rng.random(extra.sum())
    keep = (z > -575) | ((z > -960) & (h > 7.5)) | (h > 12)
    coverage = uniform_filter((chm > 3).astype(np.float32), 7)[row, col]
    # Species are illustrative. Narrow high crowns favour coconuts.
    palm = rng.random(len(x)) < np.clip(0.75 - 0.46 * coverage + 0.22 * (z > -110), 0.2, 0.84)
    palm &= h >= 6.5
    # Devil's Island and the rocky tip of the cape have low, dense scrub.
    scrub = ((z > 300) & (x > 2230) & (x < 2342)) | ((z > 217) & (x > 1041) & (x < 1185))
    palm &= ~scrub
    h[extra & scrub] *= 0.68
    flags = np.rint(h * 4) + 128 * palm + 256 * extra
    points = np.column_stack((x * 2, z * 2, flags))
    trees = np.rint(points[keep]).astype("<i2")
    emit(out / "canopy.bin", trees)
    print(
        "Crown samples",
        len(trees),
        "inferred",
        extra[keep].sum(),
        "palms",
        palm[keep].sum(),
        "median height",
        np.median(h[keep]),
    )


def coastal_strip(m):
    # Evaluate the strip that matters here, not cloud cover over the whole
    # 100 km granule. SCL classes 4–7 are a proxy, not a meteorological reading.
    xs = np.arange(-4000, 5200, 10)
    shore = poly(m["land"][0]).boundary
    sections = sh.linestrings([[[x, -4500], [x, 800]] for x in xs])
    zs = sh.bounds(sh.intersection(shore, sections))[:, 3]
    x, z = np.meshgrid(xs, np.arange(-110, 120, 10))
    e, n = UTM(*ll(x, z + zs))
    row, col = ((WINDOW[3] - n) / 20).astype(int), ((e - WINDOW[0]) / 20).astype(int)
    return xs, row, col


def visibility(folder, key, row, col):
    quality = np.load(folder / "optical" / f"{key}_scl.npy")[0]
    return np.isin(quality[row, col], [4, 5, 6, 7])


def photos(folder, out, m):
    read = satellite(folder, PHOTO)
    xs, row, col = coastal_strip(m)
    scenes = []
    spots = json.loads((Path(__file__).resolve().parents[2] / "data/spots.json").read_text())
    segments = {s["id"]: np.abs(xs - proj(s["lon"], s["lat"])[0]) < 250 for s in spots}
    for key in sorted([*CLEAR, *PARTIAL, *ARCHIVE], key=lambda name: name.split("_")[2]):
        rgb = read(key, "visual")
        Image.fromarray(rgb).save(out / f"{key.split('_')[2]}.webp", quality=94, method=6)
        usable = visibility(folder, key, row, col)
        local = {s: round(100 * float(usable[:, seg].mean())) for s, seg in segments.items()}
        scenes.append({"id": key, "usable": round(100 * float(usable.mean()), 1), "spots": local})
    bounds = [PHOTO.x, PHOTO.z, PHOTO.w * PHOTO.step, PHOTO.h * PHOTO.step]
    meta = {"bounds": bounds, "default": CLEAR[0], "scenes": scenes}
    (out / "photos.json").write_text(json.dumps(meta, indent=2) + "\n")


def build_surfaces(m, folder, out):
    nearshore(m, out)
    veg = optical(m, folder, out)
    vegetation(m, folder, out, veg)
    photos(folder, out, m)
