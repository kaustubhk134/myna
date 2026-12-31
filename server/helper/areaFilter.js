/**
 * Shared spatial + date filter for uploaded / drawn report areas.
 *
 * Live merges.observationDate is still DD-MM-YYYY text, so date filtering uses
 * the existing samplingEventDate column. Large polygons are prefiltered by
 * latitude/longitude bounds and a simplified shape, then checked against the
 * original polygon so the reported area stays the uploaded boundary.
 */
const Sequelize = require("sequelize");
const { Op } = require("sequelize");
const { geojsonToWkt } = require("./geojsonToWkt");

const SIMPLIFY_POINT_LIMIT = 400;
const SIMPLIFY_TOLERANCE = 0.0001;

function parseReportDate(value) {
  if (!value || typeof value !== "string") return null;
  const parts = value.split("-");
  if (parts.length !== 3) return null;

  let year;
  let month;
  let day;
  if (parts[0].length === 4) {
    [year, month, day] = parts;
  } else if (Number(parts[0]) > 12) {
    [day, month, year] = parts;
  } else {
    // Frontend report calls send MM-DD-YYYY.
    [month, day, year] = parts;
  }

  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function bboxFromWkt(wkt) {
  const numbers = String(wkt).match(/-?\d+(?:\.\d+)?/g);
  if (!numbers || numbers.length < 4) {
    throw new Error("Invalid WKT: could not read coordinates");
  }

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    const lng = Number(numbers[i]);
    const lat = Number(numbers[i + 1]);
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLng, minLat, maxLng, maxLat };
}

function countWktPoints(wkt) {
  const numbers = String(wkt).match(/-?\d+(?:\.\d+)?/g);
  return numbers ? Math.floor(numbers.length / 2) : 0;
}

function escapeSqlString(value) {
  return String(value).replace(/'/g, "''");
}

function buildAreaFilter(polygonText, start, end) {
  const bbox = bboxFromWkt(polygonText);
  const escapedWkt = escapeSqlString(polygonText);
  const polygonSql = `ST_GeomFromText('${escapedWkt}', 4326)`;
  const conditions = [
    { latitude: { [Op.between]: [bbox.minLat, bbox.maxLat] } },
    { longitude: { [Op.between]: [bbox.minLng, bbox.maxLng] } },
    // OLD: geom && envelope used the GIST index, which timed out on Bangalore
    // Sequelize.literal(
    //   `geom && ST_MakeEnvelope(${bbox.minLng}, ${bbox.minLat}, ${bbox.maxLng}, ${bbox.maxLat}, 4326)`
    // ),
    // NEW: the existing latitude/longitude index returns this bbox in about a second
  ];

  // OLD: Sequelize.where(ST_Within(geom, polygon), true)
  // NEW: large uploaded polygons are simplified only as a cheap prefilter.
  // Bangalore timings showed the simplified check costs about as much as the
  // exact check, so the extra prefilter is left commented out.
  // if (countWktPoints(polygonText) > SIMPLIFY_POINT_LIMIT) {
  //   conditions.push(
  //     Sequelize.literal(
  //       `ST_Within(geom, ST_Buffer(ST_SimplifyPreserveTopology(${polygonSql}, ${SIMPLIFY_TOLERANCE}), ${SIMPLIFY_TOLERANCE}))`
  //     )
  //   );
  // }

  // OLD: exact polygon test on every matching row
  // conditions.push(
  //   Sequelize.where(
  //     Sequelize.fn("ST_Within", Sequelize.col("geom"), Sequelize.fn("ST_GeomFromText", polygonText, 4326)),
  //     true
  //   )
  // );
  // NEW: keep the exact uploaded boundary; large polygons still use this check
  conditions.push(
    Sequelize.literal(`ST_Within(geom, ${polygonSql})`)
  );

  const startIso = parseReportDate(start);
  const endIso = parseReportDate(end);
  if (startIso && endIso) {
    // OLD: filtered observationDate directly, which is still text in the live DB
    // Sequelize.where(Sequelize.col("observationDate"), { [Op.between]: [start, end] })
    // NEW: use the existing date column, without changing the database
    conditions.push(
      Sequelize.where(Sequelize.col("samplingEventDate"), {
        [Op.between]: [startIso, endIso],
      })
    );
  }

  return conditions;
}

function buildAreaFilterFromGeojson(geojson, start, end) {
  return buildAreaFilter(geojsonToWkt(geojson), start, end);
}

let reportQueue = Promise.resolve();

// Large KML reports used to start every section at once and saturate the DB.
function enqueueReportQuery(work) {
  const run = reportQueue.then(work, work);
  reportQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

module.exports = {
  buildAreaFilter,
  buildAreaFilterFromGeojson,
  parseReportDate,
  bboxFromWkt,
  enqueueReportQuery,
};
