/* global google */
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Map, Polygon, GoogleApiWrapper, InfoWindow, Polyline} from 'google-maps-react';
import { useSelector } from 'react-redux';
import BaseLayerToggle from './generatereport/BaseLayerToggle';
import MapScaleBar from './generatereport/MapScaleBar';

const HeatMap = (data) => {
  const [gridBounds, setGridBounds] = useState(null);
  const completeListOfSpeciesGi = useSelector(state => state?.UserReducer?.completeListOfSpeciesGi);
  const [maxValue, setMaxValue] = useState(null);
  const [hoveredCoords, setHoveredCoords] = useState(null);
  const [uniqueIdentifiersCount, setUniqueIdentifiersCount] = useState({});
  const [newBufferdata, setNewBufferdata] = useState(null);
  const [polygonCount, setPolygonCount] = useState(0);
  const isBaseLayerControlled = data.mapBaseLayer != null;
  const [internalMapBaseLayer, setInternalMapBaseLayer] = useState('roadmap'); // roadmap | hybrid
  const mapBaseLayer = isBaseLayerControlled ? data.mapBaseLayer : internalMapBaseLayer;
  const setMapBaseLayer = (next) => {
    if (data.onMapBaseLayerChange) data.onMapBaseLayerChange(next);
    if (!isBaseLayerControlled) setInternalMapBaseLayer(next);
  };
  const heatMapInstanceRef = useRef(null);
  const [heatMapInstance, setHeatMapInstance] = useState(null);

  // Default ~5 km; shrink for tiny districts (Diu etc.) so the grid is visible
  const DEFAULT_STEP = 0.045;

  const getStepSize = (bounds) => {
    if (!bounds) return DEFAULT_STEP;
    const span = Math.max(bounds.latMax - bounds.latMin, bounds.lngMax - bounds.lngMin);
    if (!Number.isFinite(span) || span <= 0) return DEFAULT_STEP;
    // Aim for ~8–12 cells across the shorter span; clamp to [0.008, 0.045]
    return Math.min(DEFAULT_STEP, Math.max(0.008, parseFloat((span / 10).toFixed(3))));
  };

  const snapToGrid = (value, step = DEFAULT_STEP) => {
    const result = Math.floor(value / step + 1e-9) * step;
    const decimals = step < 0.01 ? 4 : 3;
    return parseFloat(result.toFixed(decimals));
  };

  const getPolygonParts = (paths) => {
    if (!paths || !Array.isArray(paths) || paths.length === 0) return [];
    if (Array.isArray(paths[0]) && paths[0][0] && typeof paths[0][0].lat === 'number') {
      return paths.filter((ring) => Array.isArray(ring) && ring.length > 0);
    }
    if (paths[0] && typeof paths[0].lat === 'number') {
      return [paths];
    }
    return [];
  };

  // 1. DATA PROCESSING - Map species counts to grid keys
  useEffect(() => {
    const locationMap = {};
    if (!Array.isArray(completeListOfSpeciesGi)) {
      setUniqueIdentifiersCount({});
      return;
    }

    // Use current region step so GI keys align with drawn cells
    const step = getStepSize(gridBounds);

    completeListOfSpeciesGi.forEach(entry => {
      const latNum = Number(entry.latitude);
      const lngNum = Number(entry.longitude);
      if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return;

      const lat = snapToGrid(latNum, step);
      const long = snapToGrid(lngNum, step);
      const latLongKey = `${lat}X${long}`;
      if (!locationMap[latLongKey]) { locationMap[latLongKey] = new Set(); }
      locationMap[latLongKey].add(entry.groupIdentifier);
    });

    const result = {};
    for (const [latLong, groupIds] of Object.entries(locationMap)) {
      result[latLong] = groupIds.size;
    }
    setUniqueIdentifiersCount(result);
  }, [completeListOfSpeciesGi, gridBounds]);

  useEffect(() => {
    const values = Object.values(uniqueIdentifiersCount);
    if (values.length > 0) {
      const maxV = Math.max(...values);
      if (maxV > 0) {
        setMaxValue(maxV);
        if (data.sethighestNumber) data.sethighestNumber(maxV);
        return;
      }
    }
    setMaxValue(null);
    if (data.sethighestNumber) data.sethighestNumber(0);
  }, [uniqueIdentifiersCount]);

  const geometryCoordsToPaths = (geometry) => {
    if (!geometry?.coordinates) return null;
    if (geometry.type === 'MultiPolygon') {
      const parts = (geometry.coordinates || [])
        .map((polygon) => polygon?.[0]?.map((c) => ({ lng: c[0], lat: c[1] })))
        .filter((path) => path?.length);
      if (!parts.length) return null;
      return parts.length === 1 ? parts[0] : parts;
    }
    const ring = geometry.coordinates[0];
    if (!ring?.length) return null;
    return ring.map((c) => ({ lng: c[0], lat: c[1] }));
  };

  // 2. BUFFER DATA PARSING
  useEffect(() => {
    if (!data.bufferData) {
      setNewBufferdata(null);
      return;
    }
    let geometry = null;
    if (data.bufferData.type === 'FeatureCollection') {
      geometry = data.bufferData?.features?.[0]?.geometry;
    } else if (data.bufferData.type === 'Feature') {
      geometry = data.bufferData?.geometry;
    }
    const paths = geometryCoordsToPaths(geometry);
    setNewBufferdata(paths || null);
  }, [data.bufferData]);

  // 3. GRID BOUNDS
  useEffect(() => {
    const pathsToMeasure = (newBufferdata && newBufferdata.length > 0) ? newBufferdata : data.paths;
    if (!pathsToMeasure || !Array.isArray(pathsToMeasure)) {
      setGridBounds(null);
      return;
    }

    const flattenArray = (arr) => arr.reduce((acc, val) => acc.concat(Array.isArray(val) ? flattenArray(val) : val), []);
    const flattened = flattenArray(pathsToMeasure).filter(
      (p) => p && typeof p.lat === 'number' && typeof p.lng === 'number' && !isNaN(p.lat) && !isNaN(p.lng)
    );

    if (flattened.length > 0) {
      setGridBounds({
        latMin: Math.min(...flattened.map((p) => p.lat)),
        latMax: Math.max(...flattened.map((p) => p.lat)),
        lngMin: Math.min(...flattened.map((p) => p.lng)),
        lngMax: Math.max(...flattened.map((p) => p.lng)),
      });
    } else {
      setGridBounds(null);
    }
  }, [data.paths, newBufferdata]);

  const getColorAndOpacity = (hotspot) => {
    if (hotspot >= 70) return { color: '#562377', fillOpacity: 0.9 };
    if (hotspot >= 30) return { color: '#3949ab', fillOpacity: 0.75 };
    if (hotspot >= 10) return { color: '#5c6bc0', fillOpacity: 0.6 };
    if (hotspot >= 3) return { color: '#7986cb', fillOpacity: 0.45 };
    if (hotspot >= 1) return { color: '#c5cae9', fillOpacity: 0.3 };
    return { color: '#FFFFFF', fillOpacity: 0 };
  };

  const isPointInRing = (point, ring) => {
    if (!ring || ring.length === 0) return false;
    const x = point.lng, y = point.lat;
    let isInside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i].lng, yi = ring[i].lat;
      const xj = ring[j].lng, yj = ring[j].lat;
      const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
      if (intersect) isInside = !isInside;
    }
    return isInside;
  };

  const isPointInPolygon = (point, polygon) => {
    const parts = getPolygonParts(polygon);
    return parts.some((ring) => isPointInRing(point, ring));
  };

  const isPointInSquare = (point, rLat, nextLat, rLng, nextLng) =>
    point.lat >= rLat && point.lat <= nextLat && point.lng >= rLng && point.lng <= nextLng;

  const lineIntersection = (A, B, C, D) => {
    const den = (A.lng - B.lng) * (C.lat - D.lat) - (A.lat - B.lat) * (C.lng - D.lng);
    if (den === 0) return null;
    const t = ((A.lng - C.lng) * (C.lat - D.lat) - (A.lat - C.lat) * (C.lng - D.lng)) / den;
    const u = ((A.lng - C.lng) * (A.lat - B.lat) - (A.lat - C.lat) * (A.lng - B.lng)) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return { lat: A.lat + t * (B.lat - A.lat), lng: A.lng + t * (B.lng - A.lng) };
    }
    return null;
  };

  const clipAgainstRing = (square, polyBoundary) => {
    const clipped = [];
    for (let i = 0; i < square.length; i++) {
      const p1 = square[i], p2 = square[(i + 1) % square.length];
      const in1 = isPointInRing(p1, polyBoundary), in2 = isPointInRing(p2, polyBoundary);
      if (in1) clipped.push(p1);
      if (in1 !== in2) {
        for (let j = 0; j < polyBoundary.length; j++) {
          const intersect = lineIntersection(p1, p2, polyBoundary[j], polyBoundary[(j + 1) % polyBoundary.length]);
          if (intersect) { clipped.push(intersect); break; }
        }
      }
    }
    return clipped;
  };

  const clipPolygon = (square, boundary) => {
    const parts = getPolygonParts(boundary);
    if (!parts.length) return [];
    const relevant = parts.filter((ring) => square.some((p) => isPointInRing(p, ring)));
    const targets = relevant.length ? relevant : parts;
    let best = [];
    targets.forEach((ring) => {
      const clipped = clipAgainstRing(square, ring);
      if (clipped.length > best.length) best = clipped;
    });
    return best;
  };

  const cellIntersectsBoundary = (square, boundary, rLat, nextLat, rLng, nextLng) => {
    const center = {
      lat: (rLat + nextLat) / 2,
      lng: (rLng + nextLng) / 2,
    };
    if (square.some((p) => isPointInPolygon(p, boundary))) return true;
    if (isPointInPolygon(center, boundary)) return true;
    return getPolygonParts(boundary).some((ring) =>
      ring.some((p) => isPointInSquare(p, rLat, nextLat, rLng, nextLng))
    );
  };

  const resolveCellPaths = (square, boundary, rLat, nextLat, rLng, nextLng) => {
    const cornersInside = square.filter((p) => isPointInPolygon(p, boundary));
    if (cornersInside.length === square.length) {
      return [square];
    }
    if (cornersInside.length > 0) {
      const clipped = clipPolygon(square, boundary);
      if (clipped.length >= 3) return [clipped];
    }

    const overlapping = getPolygonParts(boundary).filter((ring) => {
      const center = {
        lat: (rLat + nextLat) / 2,
        lng: (rLng + nextLng) / 2,
      };
      return (
        ring.some((p) => isPointInSquare(p, rLat, nextLat, rLng, nextLng)) ||
        isPointInRing(center, ring)
      );
    });
    return overlapping.filter((ring) => ring.length >= 3);
  };

  // Fit heatmap to region whenever bounds/paths are ready
  useEffect(() => {
    const map = heatMapInstanceRef.current;
    if (!map || data.mapZoomOut || !data.google?.maps || !gridBounds) return;

    const pathsToFit =
      (newBufferdata && newBufferdata.length > 0 ? newBufferdata : null) ||
      data.paths ||
      data.mapBoundary;
    const parts = getPolygonParts(pathsToFit);
    if (!parts.length) return;

    const bounds = new data.google.maps.LatLngBounds();
    parts.forEach((ring) => {
      ring.forEach((coord) => {
        if (coord?.lat != null && coord?.lng != null) {
          bounds.extend(new data.google.maps.LatLng(coord.lat, coord.lng));
        }
      });
    });
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, 40);
    }
  }, [gridBounds, newBufferdata, data.paths, data.mapBoundary, data.mapZoomOut, data.google, heatMapInstance]);

  const generateGrid = useMemo(() => {
    const polygons = [];
    if (!gridBounds) {
      return { elements: [], count: 0 };
    }

    const { latMin, latMax, lngMin, lngMax } = gridBounds;
    const boundary = (newBufferdata && newBufferdata.length > 0) ? newBufferdata : data.paths;
    if (!boundary || !getPolygonParts(boundary).length) {
      return { elements: [], count: 0 };
    }

    const effectiveMax = maxValue > 0 ? maxValue : 1;
    const step = getStepSize(gridBounds);
    const coordDecimals = step < 0.01 ? 4 : 3;
    const startLat = snapToGrid(latMin, step);
    const startLng = snapToGrid(lngMin, step);

    let count = 0;
    for (let lat = startLat; lat <= latMax + step; lat += step) {
      for (let lng = startLng; lng <= lngMax + step; lng += step) {
        const rLat = snapToGrid(lat, step);
        const rLng = snapToGrid(lng, step);
        const nextLat = parseFloat((rLat + step).toFixed(coordDecimals));
        const nextLng = parseFloat((rLng + step).toFixed(coordDecimals));

        const square = [
          { lat: rLat, lng: rLng },
          { lat: nextLat, lng: rLng },
          { lat: nextLat, lng: nextLng },
          { lat: rLat, lng: nextLng },
          { lat: rLat, lng: rLng }
        ];

        if (!cellIntersectsBoundary(square, boundary, rLat, nextLat, rLng, nextLng)) {
          continue;
        }

        const cellPaths = resolveCellPaths(square, boundary, rLat, nextLat, rLng, nextLng);
        if (!cellPaths.length) continue;

        const latLngKey = `${rLat}X${rLng}`;
        const hotspot = uniqueIdentifiersCount[latLngKey] || 0;
        const normalized = hotspot > 0 ? Math.ceil((hotspot * 100) / effectiveMax) : 0;
        const { color, fillOpacity } = getColorAndOpacity(normalized);

        cellPaths.forEach((finalPaths, pathIndex) => {
          polygons.push(
            <Polygon
              key={`cell-${rLat}-${rLng}-${count}-${pathIndex}`}
              paths={finalPaths}
              strokeColor="#000000"
              strokeWeight={0.35}
              fillColor={color}
              fillOpacity={fillOpacity}
              onMouseover={() => setHoveredCoords({
                  lat: rLat,
                  lng: rLng,
                  latLngString: `${rLat} X ${rLng} & ${normalized}%`
              })}
              onMouseout={() => setHoveredCoords(null)}
              zIndex={100}
            />
          );
        });
        count++;
      }
    }
    return { elements: polygons, count };
  }, [gridBounds, maxValue, uniqueIdentifiersCount, newBufferdata, data.paths]);

  // Avoid setState-during-render on the parent
  useEffect(() => {
    setPolygonCount(generateGrid.count);
    if (data.setPolygonsCount) data.setPolygonsCount(generateGrid.count);
  }, [generateGrid.count]);

  useEffect(() => {
    const map = heatMapInstanceRef.current;
    if (!map || !data.google?.maps?.MapTypeId) return;
    map.setMapTypeId(
      mapBaseLayer === 'hybrid'
        ? data.google.maps.MapTypeId.HYBRID
        : data.google.maps.MapTypeId.ROADMAP
    );
  }, [mapBaseLayer, data.google]);

  // Parent is relative+sized; google-maps-react Map container must stay absolute to fill it
  const mapParentStyle = {
    position: 'relative',
    width: '100%',
    height: '70vh',
  };
  const mapContainerStyle = {
    position: 'absolute',
    width: '100%',
    height: '100%',
  };
  const mapStyle = {
    width: '100%',
    height: '100%',
  };

  if (!data.google) {
    return (
      <div className="map-container relative flex justify-center items-center h-[70vh] w-[91vw] md:w-[70vw] bg-gray-100">
        <span className="text-gray-500 text-sm">Loading map…</span>
      </div>
    );
  }

  return (
    <div className="map-container relative h-[70vh] w-[91vw] md:w-[70vw]">
      {!data.hideBaseLayerToggle && (
        <BaseLayerToggle
          value={mapBaseLayer}
          onChange={setMapBaseLayer}
          style={{ position: 'absolute', top: 8, right: 8, zIndex: 1100 }}
        />
      )}
      <MapScaleBar map={heatMapInstance} />
      {gridBounds ? (
        <div style={mapParentStyle}>
          <Map
            google={data.google}
            mapType={mapBaseLayer}
            containerStyle={mapContainerStyle}
            initialCenter={{
              lat: (gridBounds.latMin + gridBounds.latMax) / 2,
              lng: (gridBounds.lngMin + gridBounds.lngMax) / 2,
            }}
            onReady={(mapProps, map) => {
              heatMapInstanceRef.current = map;
              setHeatMapInstance(map);
              if (typeof data.onMapInstance === 'function') data.onMapInstance(map);
              if (data.google?.maps?.MapTypeId) {
                map.setMapTypeId(
                  mapBaseLayer === 'hybrid'
                    ? data.google.maps.MapTypeId.HYBRID
                    : data.google.maps.MapTypeId.ROADMAP
                );
              }
              if (data.onMapReady && !data.mapZoomOut) data.onMapReady(mapProps, map);
            }}
            zoom={7}
            style={mapStyle}
            mapTypeControl={false}
            streetViewControl={false}
            fullscreenControl={false}
            scaleControl={false}
            clickableIcons={false}
            styles={[
              { featureType: "poi", stylers: [{ visibility: "off" }] },
              { featureType: "transit", stylers: [{ visibility: "off" }] },
              {
                featureType: "road",
                elementType: "labels.icon",
                stylers: [{ visibility: "off" }],
              },
            ]}
          >
            {generateGrid.elements}

            {data.mapBoundary && (
              data.isLine ? (
                <Polyline
                  key="heatmap-boundary-line"
                  path={Array.isArray(data.mapBoundary[0]) && data.mapBoundary[0]?.lat == null
                    ? data.mapBoundary.flat()
                    : data.mapBoundary}
                  strokeColor="#0000FF"
                  strokeWeight={2.5}
                  strokeOpacity={1.0}
                  zIndex={150}
                />
              ) : (
                getPolygonParts(data.mapBoundary).map((part, index) => (
                  <Polygon
                    key={`heatmap-boundary-poly-${index}`}
                    paths={part}
                    strokeColor="#0000FF"
                    strokeWeight={2}
                    fillOpacity={0}
                    zIndex={150}
                  />
                ))
              )
            )}

            {newBufferdata &&
              getPolygonParts(newBufferdata).map((part, index) => (
                <Polygon
                  key={`heatmap-buffer-${index}`}
                  paths={part}
                  strokeColor="#4F9BC0"
                  strokeWeight={1.5}
                  fillOpacity={0}
                  zIndex={151}
                />
              ))}

            <InfoWindow
              visible={!!hoveredCoords?.latLngString}
              position={{ lat: Number(hoveredCoords?.lat), lng: Number(hoveredCoords?.lng) }}
            >
              <div style={{ zIndex: '1000', color: '#000' }}>
                <p>{hoveredCoords?.latLngString}</p>
              </div>
            </InfoWindow>
          </Map>
        </div>
      ) : (
        <div className="w-full h-[70vh] flex items-center justify-center bg-gray-50 border border-dashed border-gray-300">
          <span className="text-gray-500 text-sm">
            {polygonCount === 0 ? 'Waiting for region boundary…' : 'Preparing heatmap…'}
          </span>
        </div>
      )}
    </div>
  );
};

// Keep HOC export for any standalone usage; Report should pass google from its own wrapper.
export default GoogleApiWrapper({
  apiKey: process.env.REACT_APP_API_KEY,
})(HeatMap);

export { HeatMap as HeatMapView };
