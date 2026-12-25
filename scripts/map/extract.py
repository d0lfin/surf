"""Read the country's coastline and only the local features needed for the 3D coast."""

from collections import defaultdict

import osmium


def local(node):
    return (
        node.location.valid() and 80.26 < node.lon < 80.48 and 5.91 < node.lat < 6.055
    )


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
        elif "building" in tags:
            self.records["house"].append((points, tags.get("building:levels")))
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
    return handler.records
