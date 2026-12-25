"""Read the island perimeter and local OSM features, including lagoon relations."""

from collections import defaultdict

import osmium
import shapely as sh


def local(node):
    return node.location.valid() and 80.26 < node.lon < 80.48 and 5.91 < node.lat < 6.055


class SriLanka(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.records = defaultdict(list)

    def way(self, way):
        tags = way.tags
        if not len(tags) or len(way.nodes) < 2:
            return
        natural = tags.get("natural")
        if natural != "coastline" and not local(way.nodes[0]):
            return
        points = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
        if len(points) < 2:
            return
        if natural == "coastline":
            self.records["coast"].append(points)
        elif "building" in tags and tags.get("building") not in (
            "no",
            "construction",
            "ruins",
        ):
            self.records["house"].append(
                (
                    points,
                    tags.get("building:levels"),
                    tags.get("height"),
                    tags.get("roof:shape"),
                    way.id,
                )
            )
        elif tags.get("man_made") == "breakwater":
            self.records["breakwater"].append(points)
        elif tags.get("leisure") == "swimming_pool":
            self.records["pool"].append(points)
        elif tags.get("place") == "islet":
            self.records["islet"].append(points)
        elif natural:
            self.records[natural].append(points)
        elif "waterway" in tags:
            return
        elif "landuse" in tags:
            self.records[tags["landuse"]].append(points)
        elif "highway" in tags:
            self.records["road"].append((points, tags["highway"]))
        elif "railway" in tags:
            self.records["rail"].append(points)


def read_osm(file):
    handler = SriLanka()
    handler.apply_file(str(file), locations=True, idx="flex_mem")
    # Koggala is a multipolygon with islands. A pass over ways alone omits it.
    factory = osmium.geom.WKBFactory()
    areas = (
        osmium.FileProcessor(file)
        .with_locations()
        .with_areas()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
        .with_filter(osmium.filter.TagFilter(("natural", "water"), ("waterway", "riverbank")))
    )
    for area in areas:
        if area.from_way() or not local(next(area.outer_rings())[0]):
            continue
        multi = sh.from_wkb(factory.create_multipolygon(area))
        handler.records["lake"].extend(multi.geoms)
    return handler.records
