import argparse
import json
import struct
from pathlib import Path


def read_dbf(path):
    raw = Path(path).read_bytes()
    record_count = struct.unpack_from("<I", raw, 4)[0]
    header_length = struct.unpack_from("<H", raw, 8)[0]
    record_length = struct.unpack_from("<H", raw, 10)[0]

    fields = []
    offset = 32
    while offset + 32 <= header_length and raw[offset] != 0x0D:
        desc = raw[offset : offset + 32]
        name = desc[:11].split(b"\x00", 1)[0].decode("ascii", errors="replace")
        fields.append((name, chr(desc[11]), desc[16], desc[17]))
        offset += 32

    records = []
    for index in range(record_count):
        start = header_length + index * record_length
        row = raw[start : start + record_length]
        if not row or row[0:1] == b"*":
            records.append({})
            continue
        cursor = 1
        record = {}
        for name, kind, length, decimals in fields:
            value = row[cursor : cursor + length].decode("utf-8", errors="replace").strip()
            cursor += length
            if not value:
                record[name] = None
            elif kind in {"N", "F"}:
                try:
                    record[name] = float(value) if decimals or "." in value else int(value)
                except ValueError:
                    record[name] = value
            elif kind == "L":
                record[name] = value.upper() in {"Y", "T"}
            else:
                record[name] = value
        records.append(record)
    return fields, records


def signed_area(ring):
    return sum(
        ring[i][0] * ring[(i + 1) % len(ring)][1]
        - ring[(i + 1) % len(ring)][0] * ring[i][1]
        for i in range(len(ring))
    ) / 2


def rings_to_multipolygon(rings):
    polygons = []
    for ring in rings:
        if len(ring) < 4:
            continue
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        if signed_area(ring) < 0 or not polygons:
            polygons.append([ring])
        else:
            polygons[-1].append(ring)
    return polygons


def read_shapes(path):
    raw = Path(path).read_bytes()
    shapes = []
    offset = 100
    while offset + 8 <= len(raw):
        _, content_words = struct.unpack_from(">2i", raw, offset)
        content_length = content_words * 2
        content = raw[offset + 8 : offset + 8 + content_length]
        offset += 8 + content_length
        if len(content) < 4:
            continue
        shape_type = struct.unpack_from("<i", content, 0)[0]
        if shape_type == 0:
            shapes.append(None)
            continue
        if shape_type not in {5, 15, 25}:
            raise ValueError(f"Unsupported shapefile geometry type: {shape_type}")

        num_parts, num_points = struct.unpack_from("<2i", content, 36)
        parts = list(struct.unpack_from(f"<{num_parts}i", content, 44))
        point_offset = 44 + num_parts * 4
        points = [list(struct.unpack_from("<2d", content, point_offset + i * 16)) for i in range(num_points)]
        parts.append(num_points)
        rings = [points[parts[i] : parts[i + 1]] for i in range(num_parts)]
        shapes.append({"type": "MultiPolygon", "coordinates": rings_to_multipolygon(rings)})
    return shapes


def main():
    parser = argparse.ArgumentParser(description="Convert a polygon shapefile to GeoJSON without external GIS dependencies.")
    parser.add_argument("shp")
    parser.add_argument("output")
    args = parser.parse_args()

    shp = Path(args.shp)
    fields, records = read_dbf(shp.with_suffix(".dbf"))
    shapes = read_shapes(shp)
    if len(shapes) != len(records):
        raise ValueError(f"Geometry/attribute count mismatch: {len(shapes)} vs {len(records)}")

    features = [
        {"type": "Feature", "properties": properties, "geometry": geometry}
        for properties, geometry in zip(records, shapes)
        if geometry is not None
    ]
    output = {"type": "FeatureCollection", "name": shp.stem, "features": features}
    Path(args.output).write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Converted {len(features)} features; fields: {[field[0] for field in fields]}")


if __name__ == "__main__":
    main()
