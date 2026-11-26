import React, { useEffect, useState } from "react";

const NICE_METERS = [
  10, 20, 50, 100, 200, 500,
  1000, 2000, 5000, 10000, 20000, 50000,
  100000, 200000, 500000, 1000000, 2000000,
];

const formatMetric = (meters) => {
  if (meters >= 1000) {
    return `${meters / 1000} km`;
  }
  return `${meters} m`;
};

const computeScale = (map, maxWidthPx = 110) => {
  if (!map || typeof map.getZoom !== "function" || typeof map.getCenter !== "function") {
    return null;
  }
  const zoom = map.getZoom();
  const center = map.getCenter();
  if (zoom == null || !center) return null;

  const lat = typeof center.lat === "function" ? center.lat() : center.lat;
  if (typeof lat !== "number" || !Number.isFinite(lat)) return null;

  const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  if (!Number.isFinite(metersPerPx) || metersPerPx <= 0) return null;

  const maxMeters = metersPerPx * maxWidthPx;
  let chosen = NICE_METERS[0];
  for (let i = 0; i < NICE_METERS.length; i++) {
    if (NICE_METERS[i] <= maxMeters) {
      chosen = NICE_METERS[i];
    } else {
      break;
    }
  }

  const widthPx = Math.max(24, Math.round(chosen / metersPerPx));
  return {
    label: formatMetric(chosen),
    widthPx,
  };
};

/**
 * Metric (m / km) scale bar overlay synced to a Google Maps instance.
 * Rendered as a regular DOM element so it stays visible on Map & Satellite
 * and is reliably captured by html2canvas in PDF exports.
 */
const MapScaleBar = ({ map, className = "", style }) => {
  const [scaleInfo, setScaleInfo] = useState(null);

  useEffect(() => {
    if (!map) return;

    const update = () => {
      const next = computeScale(map);
      if (next) setScaleInfo(next);
    };

    update();

    const listeners = [];
    if (typeof map.addListener === "function") {
      listeners.push(map.addListener("zoom_changed", update));
      listeners.push(map.addListener("center_changed", update));
      listeners.push(map.addListener("idle", update));
    }

    return () => {
      listeners.forEach((l) => {
        if (l && typeof l.remove === "function") l.remove();
      });
    };
  }, [map]);

  if (!scaleInfo) return null;

  return (
    <div
      className={className}
      style={{
        position: "absolute",
        bottom: 34,
        left: 12,
        zIndex: 1100,
        background: "rgba(255, 255, 255, 0.88)",
        padding: "4px 8px",
        borderRadius: 4,
        boxShadow: "0 1px 4px rgba(0,0,0,0.3)",
        border: "1px solid rgba(0,0,0,0.18)",
        pointerEvents: "none",
        fontFamily: '"Gandhi Sans Regular", sans-serif',
        fontSize: 11,
        fontWeight: 600,
        color: "#111",
        lineHeight: 1.2,
        ...style,
      }}
      aria-label={`Map scale ${scaleInfo.label}`}
    >
      <div style={{ textAlign: "center", marginBottom: 2 }}>{scaleInfo.label}</div>
      <div
        style={{
          width: scaleInfo.widthPx,
          height: 6,
          borderLeft: "2px solid #111",
          borderRight: "2px solid #111",
          borderBottom: "2px solid #111",
          boxSizing: "border-box",
        }}
      />
    </div>
  );
};

export default MapScaleBar;
