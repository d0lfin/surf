"""Fetch the public satellite-derived layers used by the local map build."""

import argparse
import concurrent.futures
import gzip
import shutil
import urllib.request
from pathlib import Path

import numpy as np
import rasterio as rio
from pyproj import Transformer
from rasterio.windows import from_bounds

BUILDINGS = "https://storage.googleapis.com/open-buildings-data/v3/polygons_s2_level_4_gzip/"
TEMPORAL = (
    "https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/3ae14_2023_06_30/"
)
HEIGHT_TILES = ["tile_V9DNHvsSK-g.tif", "tile_LAjUtRc0OSQ.tif"]
CANOPY = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/"
SENTINEL = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/44/N/MM/"
# Reviewed, nearly clear passes, plus partial or cloudy frames for comparison.
CLEAR = ["S2C_44NMM_20261130_0_L2A", "S2B_44NMM_20261122_0_L2A", "S2C_44NMM_20261107_1_L2A"]
PARTIAL = ["S2A_44NMM_20261202_1_L2A", "S2B_44NMM_20261212_0_L2A", "S2B_44NMM_20261225_0_L2A"]
ARCHIVE = ["S2A_44NMM_20240211_0_L2A", "S2B_44NMM_20241225_0_L2A"]
WINDOW = (421000, 653000, 440000, 668000)  # EPSG:32644
BANDS = {"red": "B04", "green": "B03", "blue": "B02", "nir": "B08", "scl": "SCL", "visual": "TCI"}


def download(dest, url):
    if dest.exists():
        return dest
    tmp = dest.with_suffix(".part")
    with urllib.request.urlopen(url, timeout=180) as src, tmp.open("wb") as out:
        shutil.copyfileobj(src, out, length=1024**2)
    tmp.replace(dest)
    return dest


def building_data(folder):
    # Filter by centroid first, before parsing millions of out-of-area polygons.
    subset = folder / "buildings.csv"
    if not subset.exists():
        name = "3af_buildings.csv.gz"
        archive = download(folder / name, BUILDINGS + name)
        with gzip.open(archive, "rb") as rows, subset.with_suffix(".part").open("wb") as out:
            out.write(next(rows))
            for row in rows:
                lat, lon, _ = row.split(b",", 2)
                if 5.94 < float(lat) < 6.017 and 80.306 < float(lon) < 80.428:
                    out.write(row)
        subset.with_suffix(".part").replace(subset)
    for name in HEIGHT_TILES:
        download(folder / name, TEMPORAL + name)


def crop(url, bounds, crs):
    with (
        rio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            GDAL_HTTP_MAX_RETRY=3,
            GDAL_HTTP_RETRY_DELAY=2,
            GDAL_HTTP_MULTIRANGE="SERIAL",
            GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES",
            GDAL_HTTP_TIMEOUT=90,
        ),
        rio.open(url) as ds,
    ):
        assert ds.crs.to_epsg() == crs, url
        win = from_bounds(*bounds, ds.transform).round_offsets().round_lengths()
        grid = ds.read(window=win)
        return grid, ds.window_transform(win)


def canopy(folder):
    dest = folder / "chm.tif"
    if dest.exists():
        return
    project = Transformer.from_crs(4326, 3857, always_xy=True).transform
    bounds = (*project(80.31, 5.94), *project(80.425, 6.014))
    grid, transform = crop(CANOPY + "chm/123330232.tif", bounds, 3857)
    with rio.open(
        dest.with_suffix(".part"),
        "w",
        driver="GTiff",
        width=grid.shape[2],
        height=grid.shape[1],
        dtype=grid.dtype,
        count=1,
        transform=transform,
        crs=3857,
        compress="DEFLATE",
        predictor=2,
    ) as ds:
        ds.write(grid)
    dest.with_suffix(".part").replace(dest)


def scene(folder, key, band):
    dest = folder / "optical" / f"{key}_{band}.npy"
    if dest.exists():
        return
    date = key.split("_")[2]
    url = f"{SENTINEL}{date[:4]}/{int(date[4:6])}/{key}/{BANDS[band]}.tif"
    data, transform = crop(url, WINDOW, 32644)
    assert (transform.c, transform.f) == (WINDOW[0], WINDOW[3])
    with dest.with_suffix(".part").open("wb") as f:
        np.save(f, data)
    dest.with_suffix(".part").replace(dest)
    print(key, band, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    folder = parser.parse_args().folder
    (folder / "optical").mkdir(exist_ok=True, parents=True)
    jobs = [
        (key, band)
        for key in CLEAR + PARTIAL + ARCHIVE
        for band in (BANDS if key in CLEAR else ["visual", "scl"])
    ]
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        futures = [pool.submit(scene, folder, *job) for job in jobs]
        canopy(folder)
        building_data(folder)
        for future in futures:
            future.result()


if __name__ == "__main__":
    main()
