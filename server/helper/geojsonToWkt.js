/**
 * Build PostGIS-compatible WKT from GeoJSON so analysis includes
 * every Polygon / MultiPolygon part across all features.
 */

function closeRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const closed = ring.map((point) => [Number(point[0]), Number(point[1])]);
  const first = closed[0];
  const last = closed[closed.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closed.push([first[0], first[1]]);
  }
  return closed;
}

function ringToWkt(ring) {
  return `(${ring.map((point) => `${point[0]} ${point[1]}`).join(", ")})`;
}

function polygonCoordinatesToWktPart(coordinates) {
  if (!Array.isArray(coordinates) || !coordinates.length) return null;
  const rings = coordinates.map(closeRing).filter(Boolean);
  if (!rings.length) return null;
  return `(${rings.map(ringToWkt).join(", ")})`;
}

function collectPolygonParts(geometry, parts) {
  if (!geometry) return;

  if (geometry.type === "Polygon") {
    const part = polygonCoordinatesToWktPart(geometry.coordinates);
    if (part) parts.push(part);
    return;
  }

  if (geometry.type === "MultiPolygon") {
    (geometry.coordinates || []).forEach((polygonCoords) => {
      const part = polygonCoordinatesToWktPart(polygonCoords);
      if (part) parts.push(part);
    });
    return;
  }

  if (geometry.type === "GeometryCollection") {
    (geometry.geometries || []).forEach((child) =>
      collectPolygonParts(child, parts)
    );
  }
}

/**
 * @param {object} geojson FeatureCollection | Feature | Geometry
 * @returns {string} POLYGON(...) or MULTIPOLYGON(...)
 */
function geojsonToWkt(geojson) {
  if (!geojson) {
    throw new Error("Invalid GeoJSON: empty input");
  }

  const parts = [];

  if (geojson.type === "FeatureCollection") {
    (geojson.features || []).forEach((feature) =>
      collectPolygonParts(feature?.geometry, parts)
    );
  } else if (geojson.type === "Feature") {
    collectPolygonParts(geojson.geometry, parts);
  } else {
    collectPolygonParts(geojson, parts);
  }

  if (!parts.length) {
    throw new Error("Invalid GeoJSON: no polygon geometry found");
  }

  if (parts.length === 1) {
    return `POLYGON${parts[0]}`;
  }

  return `MULTIPOLYGON(${parts.join(", ")})`;
}

module.exports = { geojsonToWkt };
