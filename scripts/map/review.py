"""One-off survey of publicly viewable source metadata and Sentinel-2 cloud masks.

Run separately from the map build. Never selects a new vintage automatically
or downloads Vantor tiles. Inspect usable dates visually before updating traces.
"""

import argparse
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import shapely as sh
from prepare import scene
from surfaces import coastal_strip, visibility

DATA = Path(__file__).resolve().parents[2] / "data"
CONFIG = "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json"
SEARCH = "https://earth-search.aws.element84.com/v1/search"


def fetch(url):
    with urlopen(url, timeout=90) as response:
        payload = json.load(response)
    if "error" in payload:
        raise ValueError(payload["error"])
    return payload


def imagery(through):
    versions = fetch(CONFIG)
    choices = []
    for key, entry in versions.items():
        match = re.search(r"\d{4}-\d{2}-\d{2}", entry["itemTitle"])
        if match and match[0] <= through:
            choices.append((match[0], key))
    release, active = max(choices)
    url = (
        versions[active]["metadataLayerUrl"]
        + "/5/query?"
        + urlencode(
            {
                "f": "json",
                "geometry": "80.314,5.944,80.418,6.003",
                "geometryType": "esriGeometryEnvelope",
                "inSR": 4326,
                "outSR": 4326,
                "returnGeometry": "true",
                "outFields": "*",
                "spatialRel": "esriSpatialRelIntersects",
            }
        )
    )
    spots = json.loads((DATA / "spots.json").read_text())
    polygons = fetch(url)["features"]
    hits = []
    for feature in polygons:
        attr = feature["attributes"]
        # Esri stores exteriors and inner rings together. Apply parity.
        area = sh.symmetric_difference_all([sh.Polygon(r) for r in feature["geometry"]["rings"]])
        covered = [s["id"] for s in spots if area.covers(sh.Point(s["lon"], s["lat"]))]
        if covered:
            keys = (
                "OBJECTID",
                "SRC_DATE",
                "SRC_RES",
                "SRC_ACC",
                "SRC_DESC",
                "NICE_DESC",
                "BlockName",
            )
            hits.append({**{k: attr.get(k) for k in keys}, "spots": covered})
    return {
        "release": release,
        "active": active,
        "source": url,
        "features": sorted(hits, key=lambda r: r["OBJECTID"]),
    }


def sentinel(folder, end):
    params = {
        "collections": "sentinel-2-l2a",
        "bbox": "80.32,5.95,80.41,5.99",
        "datetime": f"{end - timedelta(days=158)}T00:00:00Z/{end}T23:59:59Z",
        "limit": 100,
    }
    source = SEARCH + "?" + urlencode(params)
    entries = fetch(source)["features"]
    features = sorted(
        (f for f in entries if "_44NMM_" in f["id"]),
        key=lambda f: f["properties"]["datetime"],
        reverse=True,
    )[:50]
    if not features:
        raise ValueError("No matching Sentinel-2 scenes")
    (folder / "optical").mkdir(exist_ok=True, parents=True)
    _, row, col = coastal_strip(json.loads((DATA / "map/local.json").read_text()))

    def check(f):
        key = f["id"]
        scene(folder, key, "scl")
        use = visibility(folder, key, row, col)
        return {
            "id": key,
            "time": f["properties"]["datetime"],
            "usable": round(float(use.mean()) * 100, 1),
        }

    with ThreadPoolExecutor(4) as pool:
        return {"source": source, "scenes": list(pool.map(check, features))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--through", default=datetime.now(UTC).date().isoformat())
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    end = datetime.fromisoformat(args.through).date()
    report = {
        "through": str(end),
        "wayback": imagery(str(end)),
        "sentinel": sentinel(args.folder, end),
    }
    args.out.write_text(json.dumps(report, indent=2) + "\n")
