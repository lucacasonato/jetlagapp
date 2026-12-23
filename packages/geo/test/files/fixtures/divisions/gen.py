import json

feats = []
lon0, lat0 = 7.40, 43.70
step = 0.01
e = 0.0001


def ring(x0, y0, x1, y1):
    return [[round(x0, 6), round(y0, 6)], [round(x1, 6), round(y0, 6)],
            [round(x1, 6), round(y1, 6)], [round(x0, 6), round(y1, 6)],
            [round(x0, 6), round(y0, 6)]]


for i in range(6):
    for j in range(6):
        x = lon0 + i * step
        y = lat0 + j * step
        ext = ring(x + e, y + e, x + step - e, y + step - e)
        polys = [[ext]]
        if (i, j) == (2, 3):
            hole = ring(x + 0.003, y + 0.003, x + 0.006, y + 0.006)
            polys = [[ext, hole]]
            polys.append([ring(x + 0.0071, y + 0.0071, x + 0.0079, y + 0.0079)])
        # Odd cells are written the other way round: the reader normalises.
        if (i + j) % 2:
            polys = [[list(reversed(r)) for r in p] for p in polys]
        feats.append({
            "type": "Feature",
            "properties": {"id": f"d2-{i}{j}", "name": f"Cell {i}{j}", "level": 2},
            "geometry": {"type": "MultiPolygon", "coordinates": polys},
        })
with open("admin_division_2.geojsonseq", "w") as f:
    f.write("\n".join(json.dumps(x, separators=(",", ":")) for x in feats) + "\n")

lines = []
for k in range(40):
    y = lat0 + k * 0.0025
    lines.append({
        "type": "Feature",
        "properties": {"id": f"b{k:02d}", "name": None if k % 2 else f"Border {k}"},
        "geometry": {"type": "MultiLineString", "coordinates": [
            [[7.4, round(y, 6)], [7.45, round(y + 0.001, 6)]],
            [[7.45, round(y + 0.001, 6)], [7.5, round(y, 6)]],
        ]},
    })
with open("admin_border_1.geojsonseq", "w") as f:
    f.write("\n".join(json.dumps(x, separators=(",", ":")) for x in lines) + "\n")
