/**
 * One Bangalore-sized KML used to make every report API rescan millions of
 * rows. This helper scans the uploaded polygon once, keeps the matching rows
 * in a session temp table, and builds every report section from that table.
 * Old per-API queries stay in the controller as comments/fallback.
 */
const { Client } = require("pg");
const { geojsonToWkt } = require("./geojsonToWkt");
const { parseReportDate, bboxFromWkt } = require("./areaFilter");

const CACHE_TTL_MS = 10 * 60 * 1000;
const reportCache = new Map();

const IUCN_HEADER = [
  "Vulnerable",
  "Critically Endangered",
  "Near Threatened",
  "Endangered",
];
const IUCN_ORDER = {
  "Critically Endangered": 0,
  Endangered: 1,
  Vulnerable: 2,
  "Near Threatened": 3,
};
const ENDEMIC_REGIONS = [
  "Himalayas",
  "Western Himalayas",
  "Assam Plains",
  "Andaman and Nicobar Islands",
  "Central India",
  "Eastern Himalayas",
  "Indus Plains",
  "Mainland India",
  "Western Ghats & Sri Lanka",
  "Western Ghats",
  "Southern Deccan Plateau",
  "Nicobar Islands",
  "Northern Myanmar Lowlands",
  "Indian Subcontinent",
  "Andaman Islands",
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SPECIES = `category IN ('species', 'issf', 'domestic')`;
const NAME_OK = `regexp_replace("eBirdScientificName", '\\d+', '', 'g') = "eBirdScientificName"`;
const COMPLETE = `"allSpeciesReported" = '1'`;

function cacheKey(polygonText, start, end) {
  return `${start}|${end}|${polygonText}`;
}

function percentOf(count, total) {
  return Math.round((count / total) * 100);
}

function formatDisplayDate(value) {
  if (!value) return value;
  const text = String(value);
  if (/^\d{4}-/.test(text)) return text.slice(0, 10).split("-").reverse().join("-");
  return text;
}

async function withAreaTable(polygonText, start, end, work) {
  const bbox = bboxFromWkt(polygonText);
  const startIso = parseReportDate(start) || "1900-01-01";
  const endIso = parseReportDate(end) || "2100-12-31";
  const client = new Client({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    ssl: { rejectUnauthorized: false },
    statement_timeout: 300000,
    keepAlive: true,
  });
  client.on("error", (err) => {
    console.error("Uploaded area DB connection error:", err.message);
  });

  await client.connect();
  try {
    await client.query(`
      CREATE TEMP TABLE uploaded_area AS
      SELECT
        category,
        "eBirdScientificName",
        "iucnCategory",
        "citesAppendix",
        "cmsAppendix",
        "soibConcernStatus",
        "migratoryStatusWithinIndia",
        "wpaSchedule",
        "indiaEndemic",
        "samplingEventDate",
        "observationDate",
        "indiaChecklistScientificName",
        "indiaChecklistCommonName",
        "uniqueValue",
        "endemicRegion",
        "allSpeciesReported",
        "groupIdentifier",
        "samplingEventIdentifier",
        "localityId",
        locality,
        "localityType",
        latitude,
        longitude,
        "onePercentEstimates",
        "observationCount",
        "durationMinutes",
        "observerId"
      FROM merges
      WHERE latitude BETWEEN $1 AND $2
        AND longitude BETWEEN $3 AND $4
        AND "samplingEventDate" BETWEEN $5::date AND $6::date
        AND ST_Within(geom, ST_GeomFromText($7, 4326))
    `, [bbox.minLat, bbox.maxLat, bbox.minLng, bbox.maxLng, startIso, endIso, polygonText]);
    console.log("Uploaded area temp table ready");
    const indexStarted = Date.now();
    // Session-only indexes on the temp table; live schema is unchanged.
    await client.query(`CREATE INDEX ON uploaded_area ("groupIdentifier")`);
    await client.query(`CREATE INDEX ON uploaded_area ("indiaChecklistScientificName")`);
    await client.query(`CREATE INDEX ON uploaded_area ("samplingEventDate")`);
    console.log("Uploaded area temp indexes ready", Date.now() - indexStarted, "ms");

    return await work(client);
  } finally {
    await client.end();
  }
}

async function latestSightings(client, extraWhere, regionColumn) {
  const totalRow = await client.query(
    `SELECT COUNT(DISTINCT "groupIdentifier") FILTER (WHERE ${COMPLETE})::int AS total FROM uploaded_area`
  );
  const total = Number(totalRow.rows[0].total) || 0;
  const rows = await client.query(`
    SELECT
      counts."${regionColumn}",
      counts."indiaChecklistScientificName",
      counts."indiaChecklistCommonName",
      counts."uniqueValue",
      counts.lists,
      TO_CHAR(counts.day, 'DD-MM-YYYY') AS "observationDate",
      latest."samplingEventIdentifier"
    FROM (
      SELECT
        "${regionColumn}",
        "indiaChecklistScientificName",
        "indiaChecklistCommonName",
        "uniqueValue",
        COUNT(DISTINCT "groupIdentifier") FILTER (WHERE ${COMPLETE}) AS lists,
        MAX("samplingEventDate") AS day
      FROM uploaded_area
      WHERE ${extraWhere}
      GROUP BY 1, 2, 3, 4
    ) counts
    LEFT JOIN (
      SELECT DISTINCT ON ("${regionColumn}", "indiaChecklistScientificName", "indiaChecklistCommonName", "uniqueValue")
        "${regionColumn}",
        "indiaChecklistScientificName",
        "indiaChecklistCommonName",
        "uniqueValue",
        "samplingEventIdentifier"
      FROM uploaded_area
      WHERE ${extraWhere}
      ORDER BY "${regionColumn}", "indiaChecklistScientificName", "indiaChecklistCommonName", "uniqueValue",
               "samplingEventDate" DESC, "samplingEventIdentifier"
    ) latest
      ON latest."uniqueValue" = counts."uniqueValue"
     AND latest."indiaChecklistScientificName" = counts."indiaChecklistScientificName"
  `);

  const unique = new Map();
  rows.rows.forEach((row) => {
    if (!unique.has(row.uniqueValue)) unique.set(row.uniqueValue, row);
  });
  return [...unique.values()].map((row) => {
    const percentage = percentOf(Number(row.lists), total);
    return { ...row, percentage: Number.isNaN(percentage) ? "0%" : `${percentage}%` };
  });
}

function buildSeasonal(speciesRows, monthRows) {
  const results = speciesRows.filter((ele) => /^(?!.*(Resident|Uncertain)).*$/.test(ele.migratoryStatusWithinIndia));
  const scientificNameCounts = {};
  results.forEach((result) => {
    const name = result.indiaChecklistCommonName;
    const monthCount = Number(result.count) || 0;
    if (!name || monthCount === 0) return;
    scientificNameCounts[name] = (scientificNameCounts[name] || 0) + monthCount;
  });
  const top10BirdNames = Object.entries(scientificNameCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name]) => name);

  const birdData = {};
  results.forEach((result) => {
    const birdName = result.indiaChecklistCommonName;
    const monthName = MONTHS[Number(result.month) - 1];
    if (!birdData[birdName]) {
      birdData[birdName] = {
        indiaChecklistCommonName: birdName,
        indiaChecklistScientificName: result.indiaChecklistScientificName,
        monthlyData: {},
      };
    }
    birdData[birdName].monthlyData[monthName] =
      (birdData[birdName].monthlyData[monthName] || 0) + (Number(result.count) || 0);
  });

  const sortedBirdData = {};
  Object.keys(birdData).sort().forEach((birdName) => {
    sortedBirdData[birdName] = {};
    MONTHS.forEach((month) => {
      sortedBirdData[birdName][month] = birdData[birdName].monthlyData[month] || 0;
    });
  });

  const monthGroupCountMap = {};
  MONTHS.forEach((month) => {
    monthGroupCountMap[month] = 0;
  });
  monthRows.forEach((item) => {
    if (item.allSpeciesReported === "1") {
      monthGroupCountMap[MONTHS[Number(item.month) - 1]] += Number(item.uniqueGroupCount) || 0;
    }
  });
  if (Object.values(monthGroupCountMap).some((value) => value === 0)) {
    return { msg: "denominator is zero" };
  }

  return top10BirdNames.map((birdName) => ({
    indiaChecklistScientificName: birdData[birdName].indiaChecklistScientificName,
    indiaChecklistCommonName: birdName,
    monthlyData: MONTHS.map((month) => {
      const count = sortedBirdData[birdName][month] || 0;
      return {
        month,
        count,
        percentage: monthGroupCountMap[month] === 0
          ? "0%"
          : `${((count / monthGroupCountMap[month]) * 100).toFixed(1)}%`,
      };
    }),
  }));
}

async function buildAllSections(polygonText, start, end) {
  return withAreaTable(polygonText, start, end, async (client) => {
    const step = async (label, work) => {
      const started = Date.now();
      const result = await work();
      console.log("Uploaded area step", label, Date.now() - started, "ms");
      return result;
    };
    const count1Row = (await step("count1", () => client.query(`
      SELECT
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Vulnerable' AND ${NAME_OK}) AS "Vulnerable",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Critically Endangered' AND ${NAME_OK}) AS "Critically Endangered",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Near Threatened' AND ${NAME_OK}) AS "Near Threatened",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Endangered' AND ${NAME_OK}) AS "Endangered"
      FROM uploaded_area
    `))).rows[0];

    const count2Row = (await client.query(`
      SELECT
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "citesAppendix" = 'Appendix I') AS "citesAppendixI",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "citesAppendix" = 'Appendix II') AS "citesAppendixII",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "cmsAppendix" = 'Appendix I') AS "cmsAppendixI",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "cmsAppendix" = 'Appendix II') AS "cmsAppendixII",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "soibConcernStatus" = 'High') AS "highConcern",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "soibConcernStatus" = 'Moderate') AS "moderateConcern"
      FROM uploaded_area
    `)).rows[0];

    const count3Row = (await client.query(`
      SELECT
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE ${SPECIES}) AS total,
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "migratoryStatusWithinIndia" !~ '(Resident|Uncertain)' AND ${SPECIES}) AS migrate,
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "soibConcernStatus" = 'High' AND ${SPECIES}) AS soib,
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "wpaSchedule" = 'Schedule-I') AS "scheduleI",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "indiaEndemic" = 'Yes' AND ${SPECIES}) AS "indiaEndemic",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Vulnerable' AND ${NAME_OK}) AS "Vulnerable",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Critically Endangered' AND ${NAME_OK}) AS "Critically Endangered",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Near Threatened' AND ${NAME_OK}) AS "Near Threatened",
        COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE "iucnCategory" = 'Endangered' AND ${NAME_OK}) AS "Endangered"
      FROM uploaded_area
    `)).rows[0];

    const yearRows = (await client.query(`
      SELECT "eBirdScientificName", MIN("samplingEventDate") AS "firstSeen"
      FROM uploaded_area
      WHERE ${SPECIES} AND "eBirdScientificName" IS NOT NULL
      GROUP BY "eBirdScientificName"
    `)).rows;

    const soib = await step("soib", () => latestSightings(
      client,
      `"iucnCategory" IN ('Vulnerable', 'Critically Endangered', 'Near Threatened', 'Endangered', 'Least Concern')
       AND "soibConcernStatus" = 'High'`,
      "iucnCategory"
    ));
    const iucn = await step("iucn", () => latestSightings(
      client,
      `"iucnCategory" IN ('Critically Endangered', 'Vulnerable', 'Near Threatened', 'Endangered')`,
      "iucnCategory"
    ));
    const endemic = await step("endemic", () => latestSightings(
      client,
      `"endemicRegion" IN (${ENDEMIC_REGIONS.map((region) => `'${region.replace(/'/g, "''")}'`).join(", ")})`,
      "endemicRegion"
    ));

    const mostCommonRows = (await client.query(`
      SELECT
        "indiaChecklistScientificName",
        "indiaChecklistCommonName",
        "uniqueValue",
        COUNT(DISTINCT "groupIdentifier") FILTER (WHERE ${COMPLETE}) AS lists
      FROM uploaded_area
      WHERE ${SPECIES}
      GROUP BY 1, 2, 3
    `)).rows;
    const completeTotal = Number((await client.query(
      `SELECT COUNT(DISTINCT "groupIdentifier") FILTER (WHERE ${COMPLETE})::int AS total FROM uploaded_area`
    )).rows[0].total) || 0;
    const mostCommonCounts = {};
    const mostCommonUnique = new Map();
    mostCommonRows.forEach((row) => {
      if (Number(row.lists)) {
        mostCommonCounts[row.indiaChecklistScientificName] =
          (mostCommonCounts[row.indiaChecklistScientificName] || 0) + Number(row.lists);
      }
      if (!mostCommonUnique.has(row.uniqueValue)) mostCommonUnique.set(row.uniqueValue, row);
    });

    const seasonalSpecies = (await client.query(`
      SELECT
        "indiaChecklistScientificName",
        "indiaChecklistCommonName",
        "uniqueValue",
        "migratoryStatusWithinIndia",
        EXTRACT(MONTH FROM "samplingEventDate") AS month,
        COUNT(DISTINCT "groupIdentifier") FILTER (WHERE ${COMPLETE}) AS count
      FROM uploaded_area
      WHERE ${SPECIES}
      GROUP BY 1, 2, 3, 4, 5
    `)).rows;
    const seasonalMonths = (await client.query(`
      SELECT
        "allSpeciesReported",
        EXTRACT(MONTH FROM "samplingEventDate") AS month,
        COUNT(DISTINCT "groupIdentifier") AS "uniqueGroupCount"
      FROM uploaded_area
      GROUP BY 1, 2
    `)).rows;

    const hotspots = (await client.query(`
      SELECT
        "localityId",
        MIN(latitude) AS latitude,
        MIN(longitude) AS longitude,
        COUNT(DISTINCT "eBirdScientificName") AS count,
        MIN(locality) AS locality
      FROM uploaded_area
      WHERE "localityType" = 'H' AND ${SPECIES}
      GROUP BY "localityId"
      ORDER BY count DESC
      LIMIT 5
    `)).rows;

    const completeList = (await client.query(`
      SELECT DISTINCT ON ("indiaChecklistScientificName")
        "indiaChecklistScientificName",
        "migratoryStatusWithinIndia",
        "indiaChecklistCommonName",
        "uniqueValue",
        "endemicRegion",
        "soibConcernStatus",
        "wpaSchedule",
        "iucnCategory"
      FROM uploaded_area
      WHERE "indiaChecklistScientificName" IS NOT NULL
      ORDER BY "indiaChecklistScientificName", "uniqueValue"
    `)).rows.sort((a, b) => a.uniqueValue - b.uniqueValue);

    const giList = (await step("giList", () => client.query(`
      SELECT "groupIdentifier", latitude, longitude, "samplingEventIdentifier"
      FROM uploaded_area
      WHERE "allSpeciesReported" = '1'
      GROUP BY 1, 2, 3, 4
      ORDER BY latitude ASC
    `))).rows.map((row) => {
      if (!row.groupIdentifier || row.groupIdentifier === "NA") {
        row.groupIdentifier = row.samplingEventIdentifier;
      }
      return row;
    });

    const waterbirds = (await client.query(`
      SELECT
        "indiaChecklistScientificName",
        "onePercentEstimates",
        "indiaChecklistCommonName",
        MAX(CASE WHEN "observationCount" ~ '^[0-9]+(\\.[0-9]+)?$' THEN "observationCount"::numeric END) AS "highestCongregation",
        "uniqueValue",
        (array_agg("samplingEventIdentifier" ORDER BY
          CASE WHEN "observationCount" ~ '^[0-9]+(\\.[0-9]+)?$' THEN "observationCount"::numeric ELSE 0 END DESC,
          "samplingEventIdentifier"))[1] AS "samplingEventIdentifier",
        (array_agg("observationDate" ORDER BY
          CASE WHEN "observationCount" ~ '^[0-9]+(\\.[0-9]+)?$' THEN "observationCount"::numeric ELSE 0 END DESC,
          "samplingEventIdentifier"))[1] AS "observationDate"
      FROM uploaded_area
      WHERE "onePercentEstimates" IS NOT NULL
        AND "onePercentEstimates" <> ''
        AND "observationCount" <> 'X'
      GROUP BY 1, 2, 3, 5
      ORDER BY "uniqueValue" ASC
    `)).rows;

    const effortRow = (await client.query(`
      SELECT
        COUNT(*)::int AS observations,
        COUNT(DISTINCT "samplingEventIdentifier") AS lists,
        COUNT(DISTINCT "groupIdentifier") AS "uniqueLists",
        COUNT(DISTINCT "observerId")::int AS observers
      FROM uploaded_area
    `)).rows[0];
    const durationRow = (await client.query(`
      SELECT COALESCE(SUM(duration_minutes), 0) AS total_minutes
      FROM (
        SELECT MIN(
          CASE
            WHEN "durationMinutes" ~ '^[0-9]+(\\.[0-9]+)?$' THEN "durationMinutes"::numeric
            ELSE NULL
          END
        ) AS duration_minutes
        FROM uploaded_area
        GROUP BY "groupIdentifier"
      ) list_durations
    `)).rows[0];

    const firstSeenByYear = {};
    yearRows.forEach(({ firstSeen }) => {
      const year = new Date(firstSeen).getFullYear();
      if (year >= 1900) firstSeenByYear[year] = (firstSeenByYear[year] || 0) + 1;
    });
    const startYear = Number((parseReportDate(start) || "1900-01-01").slice(0, 4));
    const endYear = Number((parseReportDate(end) || "2100-12-31").slice(0, 4));
    const graph = {};
    let cumulative = 0;
    Object.keys(firstSeenByYear).map(Number).sort((a, b) => a - b).forEach((year) => {
      cumulative += firstSeenByYear[year];
      if (year >= startYear && year <= endYear) graph[year] = cumulative;
    });

    const waterbirdData = [];
    const waterbirdBest = {};
    waterbirds.forEach((item) => {
      const observationCount = parseInt(item.highestCongregation, 10);
      const onePercentEstimates = parseInt(item.onePercentEstimates, 10);
      if (observationCount > onePercentEstimates) {
        if (!waterbirdBest[item.indiaChecklistScientificName] ||
            waterbirdBest[item.indiaChecklistScientificName].highestCongregation < observationCount) {
          waterbirdBest[item.indiaChecklistScientificName] = {
            indiaChecklistCommonName: item.indiaChecklistCommonName,
            indiaChecklistScientificName: item.indiaChecklistScientificName,
            highestCongregation: item.highestCongregation,
            maxObservationCount: Math.round(observationCount / onePercentEstimates),
            onePercentBiographicPopulation: item.onePercentEstimates,
            uniqueValue: item.uniqueValue,
            samplingEventIdentifier: item.samplingEventIdentifier,
            observationDate: formatDisplayDate(item.observationDate),
          };
        }
      }
    });
    waterbirdData.push(...Object.values(waterbirdBest));

    return {
      count1: {
        iucnRedListCategoriesCount: {
          Vulnerable: Number(count1Row.Vulnerable),
          "Critically Endangered": Number(count1Row["Critically Endangered"]),
          "Near Threatened": Number(count1Row["Near Threatened"]),
          Endangered: Number(count1Row.Endangered),
        },
      },
      count2: {
        soibConservationConcernSpecies: [
          { species: "Moderate Priority", count: Number(count2Row.moderateConcern) },
          { species: "High Priority", count: Number(count2Row.highConcern) },
        ],
        citesAppendixSpecies: [
          { species: "Appendix I", count: Number(count2Row.citesAppendixI) },
          { species: "Appendix II", count: Number(count2Row.citesAppendixII) },
        ],
        cmsAppendixSpecies: [
          { species: "Appendix I", count: Number(count2Row.cmsAppendixI) },
          { species: "Appendix II", count: Number(count2Row.cmsAppendixII) },
        ],
      },
      count3: {
        total: Number(count3Row.total),
        migrate: Number(count3Row.migrate),
        soibHighPriority: Number(count3Row.soib),
        scheduleI: Number(count3Row.scheduleI),
        indiaEndemic: Number(count3Row.indiaEndemic),
        iucnRedList:
          Number(count3Row.Vulnerable) +
          Number(count3Row["Critically Endangered"]) +
          Number(count3Row.Endangered),
      },
      graph,
      soibConcernStatus: soib
        .map((s) => ({
          indiaChecklistScientificName: s.indiaChecklistScientificName,
          indiaChecklistCommonName: s.indiaChecklistCommonName,
          uniqueValue: s.uniqueValue,
          percentage: s.percentage,
          samplingEventIdentifier: s.samplingEventIdentifier,
          observationDate: s.observationDate,
        }))
        .sort((a, b) => parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10)),
      iucnRedListSpeicies: iucn
        .map((s) => ({
          region: s.iucnCategory,
          indiaChecklistScientificName: s.indiaChecklistScientificName,
          indiaChecklistCommonName: s.indiaChecklistCommonName,
          uniqueValue: s.uniqueValue,
          percentage: s.percentage,
          samplingEventIdentifier: s.samplingEventIdentifier,
          observationDate: s.observationDate,
        }))
        .sort((a, b) => IUCN_ORDER[a.region] - IUCN_ORDER[b.region] || parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10)),
      endemincSpecies: endemic
        .map((s) => ({
          region: s.endemicRegion,
          indiaChecklistScientificName: s.indiaChecklistScientificName,
          indiaChecklistCommonName: s.indiaChecklistCommonName,
          uniqueValue: s.uniqueValue,
          percentage: s.percentage,
          samplingEventIdentifier: s.samplingEventIdentifier,
          observationDate: s.observationDate,
        }))
        .sort((a, b) => parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10)),
      mostCommonSpecies: [...mostCommonUnique.values()]
        .map(({ indiaChecklistScientificName, indiaChecklistCommonName }) => {
          const count = mostCommonCounts[indiaChecklistScientificName];
          const percentage = percentOf(count, completeTotal);
          return {
            indiaChecklistScientificName,
            indiaChecklistCommonName,
            count,
            percentage: Number.isNaN(percentage) ? "0" : percentage,
          };
        })
        .sort((a, b) => parseInt(b.percentage, 10) - parseInt(a.percentage, 10))
        .slice(0, 10),
      seasonalChart: buildSeasonal(seasonalSpecies, seasonalMonths),
      hotspotArea: hotspots,
      completeListOfSpecies: completeList,
      completeListOfSpeciesGi: giList,
      waterBirdCongregations: { data: waterbirdData, success: true },
      effortsDetails: {
        data: {
          numberOfObservations: Number(effortRow.observations),
          numberOfList: effortRow.lists,
          numberOfUniqueLists: effortRow.uniqueLists,
          totalNumberOfObservers: Number(effortRow.observers),
          totalNumberOfHours: Math.floor(Number(durationRow.total_minutes) / 60),
        },
      },
    };
  });
}

async function getUploadedAreaReport(req) {
  if (!req.file?.buffer) return null;
  const geojson = JSON.parse(req.file.buffer.toString("utf-8"));
  const polygonText = geojsonToWkt(geojson);
  const start = req.query.start || "01-01-1900";
  const end = req.query.end || "";
  const key = cacheKey(polygonText, start, end);
  const cached = reportCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.promise;

  const promise = buildAllSections(polygonText, start, end)
    .then((report) => {
      console.log("Uploaded area report sections ready");
      // Keep the finished report available after a long first scan.
      const entry = reportCache.get(key);
      if (entry) entry.expires = Date.now() + CACHE_TTL_MS;
      return report;
    })
    .catch((error) => {
      reportCache.delete(key);
      throw error;
    });
  // OLD: expiry started when the scan began, so a long report expired immediately
  // reportCache.set(key, { expires: Date.now() + CACHE_TTL_MS, promise });
  reportCache.set(key, { expires: Date.now() + CACHE_TTL_MS + 15 * 60 * 1000, promise });
  return promise;
}

async function sendUploadedAreaSection(req, res, section) {
  try {
    const report = await getUploadedAreaReport(req);
    if (!report) return false;
    console.log("Sending uploaded area section", section);
    res.send(report[section]);
    console.log("Sent uploaded area section", section);
    return true;
  } catch (error) {
    console.error("Uploaded area report failed:", error);
    res.status(500).send({ error: error.message });
    return true;
  }
}

module.exports = { sendUploadedAreaSection };
