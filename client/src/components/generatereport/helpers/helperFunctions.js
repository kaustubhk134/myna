import mixpanel from "mixpanel-browser";
import dayjs from "dayjs";

/** Max length for report names (raised to fit geography + date range). */
export const REPORT_NAME_MAX_LENGTH = 80;

/** Strip file extension for default report naming. */
export const getFileBaseName = (fileName) => {
  if (!fileName || typeof fileName !== "string") return "";
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot <= 0) return fileName;
  return fileName.slice(0, lastDot);
};

const pushPolygonCoordinates = (geometry, polygons) => {
  if (!geometry) return;
  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates)) {
    polygons.push(geometry.coordinates);
  } else if (geometry.type === "MultiPolygon") {
    (geometry.coordinates || []).forEach((coords) => polygons.push(coords));
  } else if (geometry.type === "GeometryCollection") {
    (geometry.geometries || []).forEach((child) =>
      pushPolygonCoordinates(child, polygons)
    );
  }
};

const collectFeatures = (input) => {
  if (!input) return [];
  if (input.type === "FeatureCollection") return input.features || [];
  if (input.type === "Feature") return [input];
  if (input.type && input.coordinates) {
    return [{ type: "Feature", properties: {}, geometry: input }];
  }
  // shpjs can return { layerName: FeatureCollection }
  if (typeof input === "object" && !Array.isArray(input)) {
    return Object.values(input).flatMap((value) => collectFeatures(value));
  }
  return [];
};

/**
 * Merge all Polygon / MultiPolygon parts from an upload into one FeatureCollection
 * with a single Polygon or MultiPolygon feature so analysis + map use the full region.
 */
export const normalizeUploadedGeojson = (input) => {
  const features = collectFeatures(input);
  const polygons = [];
  features.forEach((feature) =>
    pushPolygonCoordinates(feature?.geometry, polygons)
  );

  if (!polygons.length) {
    return input;
  }

  const geometry =
    polygons.length === 1
      ? { type: "Polygon", coordinates: polygons[0] }
      : { type: "MultiPolygon", coordinates: polygons };

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: features[0]?.properties || {},
        geometry,
      },
    ],
  };
};

const formatDateRangeSuffix = (startDate, endDate) => {
  if (!startDate || !endDate) return "";
  const start = dayjs(startDate).format("YYYYMMDD");
  const end = dayjs(endDate).format("YYYYMMDD");
  if (start === "Invalid Date" || end === "Invalid Date") return "";
  return `_${start}-${end}`;
};

/**
 * Build a default report name from the active input type.
 * Priority: uploaded file → geography hierarchy → drawn polygon.
 */
export const buildDefaultReportName = ({
  uploadedSourceFileName,
  selectedState,
  selectedCounty,
  selectedLocality,
  newPolygon,
  startDate,
  endDate,
}) => {
  let base = "";

  if (uploadedSourceFileName) {
    base = getFileBaseName(uploadedSourceFileName);
  } else if (selectedState) {
    const parts = [selectedState];
    if (selectedCounty) parts.push(selectedCounty);
    if (selectedLocality) parts.push(selectedLocality);
    base = parts.join("_");
  } else if (newPolygon) {
    base = "Polygon Report";
  }

  if (!base) return "";

  const withDates = `${base}${formatDateRangeSuffix(startDate, endDate)}`;
  return withDates.slice(0, REPORT_NAME_MAX_LENGTH);
};

export const recordVisit = () => {
  if (!localStorage.getItem("visited")) {
    localStorage.setItem("visited", true);
    createTrack("visit");
  }
};
export const createTrackMiddlewareForPdfGenerate = (reciever) => {
  const condition = reciever.slice(0, -1) + "P";
  createTrack(condition);
};
export const createTrack = (reciever) => {
  let emit = "";
  switch (reciever) {
    case "visit":
      emit = "Unique Visit";
      break;
    case "polygonR":
      emit = "Report generated with Polygon";
      break;
    case "kmlR":
      emit = "Report generated with Kml";
      break;
    case "zipR":
      emit = "Report generated with Shape File";
      break;
    case "jsonR":
      emit = "Report generated with Geojson";
      break;
    case "districtR":
      emit = "Report generated with Geography(District)";
      break;
    case "localityR":
      emit = "Report generated with Geography(Locality)";
      break;
    case "polygonP":
      emit = "Pdf downloaded with Polygon";
      break;
    case "kmlP":
      emit = "Pdf downloaded with Kml";
      break;
    case "zipP":
      emit = "Pdf downloaded with Shape File";
      break;
    case "jsonP":
      emit = "Pdf downloaded with Geojson";
      break;
    case "districtP":
      emit = "Pdf downloaded with Geography(District)";
      break;
    case "localityP":
      emit = "Pdf downloaded with Geography(Locality)";
      break;
    default:
      break;
  }
  mixpanel.track(emit);
};
export const calculateCentroid = (points) => {
  const totalPoints = points.length;

  // Calculate sum of X and Y coordinates
  const sum = points.reduce(
    (acc, point) => {
      return [acc[0] + point[0], acc[1] + point[1]];
    },
    [0, 0]
  );

  // Calculate average X and Y coordinates
  const avgX = sum[0] / totalPoints;
  const avgY = sum[1] / totalPoints;
  return [avgY, avgX];
};
export const calculateZoom = (points) => {
  // Calculate sum of X and Y coordinates
  const max = points.reduce(
    (acc, point) => {
      return [Math.max(acc[0], point[0]), Math.max(acc[1], point[1])];
    },
    [0, 0]
  );

  const min = points.reduce(
    (acc, point) => {
      return [Math.min(acc[0], point[0]), Math.min(acc[1], point[1])];
    },
    [Infinity, Infinity]
  );
  const maxDifferenceDegree = Math.max(max[0] - min[0], max[1] - min[1]);
  const maxDifferenceKms = maxDifferenceDegree * 111;

  let requiredZoom = 12;
  maxDifferenceKms <= 1 && (requiredZoom = 16);
  maxDifferenceKms > 1 && maxDifferenceKms < 10 && (requiredZoom = 13);
  maxDifferenceKms >= 10 && maxDifferenceKms < 60 && (requiredZoom = 11);
  maxDifferenceKms >= 60 && maxDifferenceKms < 200 && (requiredZoom = 9);
  maxDifferenceKms >= 200 && maxDifferenceKms < 300 && (requiredZoom = 8);
  maxDifferenceKms >= 300 && (requiredZoom = 7);

  // Calculate average X and Y coordinates

  return requiredZoom;
};




 export const getPolygonCenter = (polygon, google) => {
  // debugger;
  if (polygon && polygon.length > 0 && google) {
    const bounds = new google.maps.LatLngBounds();

    const flattenPolygon = (polygon) => {
      const result = [];

      const flatten = (parts) => {
        parts.forEach((part) => {
          if (Array.isArray(part[0])) {
            flatten(part); 
          } else {
            result.push(part); 
          }
        });
      };

      flatten(polygon);
      return result;
    };
 
    const flattenedPolygon = flattenPolygon(polygon);

    flattenedPolygon.forEach((point) => {
      if (isFinite(point.lat) && isFinite(point.lng)) {
        bounds.extend(new google.maps.LatLng(point.lat, point.lng));
      }
    });

    const center = bounds.getCenter();

    const centerLat = center.lat();
    const centerLng = center.lng();

    if (isNaN(centerLat) || isNaN(centerLng)) {
      const totalPoints = flattenedPolygon.length;
      const latSum = flattenedPolygon.reduce((sum, point) => sum + point.lat, 0);
      const lngSum = flattenedPolygon.reduce((sum, point) => sum + point.lng, 0);
      const manualCenter = {
        lat: latSum / totalPoints,
        lng: lngSum / totalPoints,
      };
      console.log('manualCenter',manualCenter);
      return manualCenter;
    }
    console.log( {lat: centerLat, lng: centerLng});
    return { lat: centerLat, lng: centerLng };
  }

  return { lat: 25.21, lng: 79.32 }; 
};
