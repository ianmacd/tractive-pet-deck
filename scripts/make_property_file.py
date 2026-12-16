"""Makes a property file for the plugin from a boundary and a set of named areas.

Usage: python3 -I scripts/make_property_file.py BOUNDARY.geojson AREAS.geojson OUT.geojson [FORBIDDEN_IDS] [GATES]
  FORBIDDEN_IDS: comma-separated area ids, e.g. G17d,G18,G20
  GATES: "Name@lat,lon;Name@lat,lon"

Areas need properties "name" (and optionally "id" and "kind"). Outlines are simplified to 0.2 m.
Needs shapely.
"""
import json, sys
from shapely.geometry import shape, mapping

boundary_path, areas_path, out_path = sys.argv[1:4]
forbidden = set(filter(None, (sys.argv[4] if len(sys.argv) > 4 else "").split(",")))
gates = [g for g in (sys.argv[5] if len(sys.argv) > 5 else "").split(";") if "@" in g]
TOL = 0.2 / 111_000  # ~0.2 m in degrees

def rounded(geom):
    def r(c):
        return [round(c[0], 7), round(c[1], 7)] if isinstance(c[0], float) else [r(x) for x in c]
    m = mapping(geom)
    return {"type": m["type"], "coordinates": r(json.loads(json.dumps(m["coordinates"])))}

b = json.load(open(boundary_path))["features"][0]
feats = [{"type": "Feature", "properties": {"role": "boundary", "name": "Home"}, "geometry": rounded(shape(b["geometry"]).simplify(TOL, preserve_topology=True))}]
for f in json.load(open(areas_path))["features"]:
    p = f["properties"]
    if not p.get("name"):
        continue
    feats.append({"type": "Feature", "properties": {"id": p.get("id"), "name": p["name"], "kind": p.get("kind"), "forbidden": p.get("id") in forbidden},
                  "geometry": rounded(shape(f["geometry"]).simplify(TOL, preserve_topology=True))})
for g in gates:
    name, ll = g.split("@")
    lat, lon = map(float, ll.split(","))
    feats.append({"type": "Feature", "properties": {"role": "gate", "name": name}, "geometry": {"type": "Point", "coordinates": [lon, lat]}})
json.dump({"type": "FeatureCollection", "features": feats}, open(out_path, "w"), separators=(",", ":"))
print(f"{len(feats)} features -> {out_path}")
