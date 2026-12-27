/**
 * Read-only report queries for an uploaded / drawn area.
 *
 * Large areas (e.g. Bangalore Urban) hold millions of observations, so the
 * database does the counting and only the finished figures reach Node. Each
 * report section reads the area once.
 */
const db = require("../config/db");

const GROUP_ID = `CASE WHEN "groupIdentifier" IS NULL OR "groupIdentifier" IN ('NA', '')
  THEN "samplingEventIdentifier" ELSE "groupIdentifier" END`;
const OBS_DATE = `TO_DATE("observationDate", 'DD-MM-YYYY')`;
const SPECIES = `category IN ('species', 'issf', 'domestic')`;

const areaFilter = (start, end) =>
  `ST_Within(ST_SetSRID(ST_MakePoint(longitude, latitude), 4326), ST_GeomFromText(:wkt, 4326))` +
  (start && end ? ` AND ${OBS_DATE} BETWEEN :start AND :end` : "");

// A large area matches millions of rows scattered across the table. Turning off
// plain index scans makes PostgreSQL collect the matches first and then read
// them in disk order, which is far faster. SET LOCAL ends with the transaction.
const select = (sql, { wkt, start, end }) =>
  db.transaction(async (transaction) => {
    await db.query("SET LOCAL enable_indexscan = off", { transaction });
    return db.query(sql, {
      replacements: { wkt, start, end },
      type: db.QueryTypes.SELECT,
      transaction,
    });
  });

/** Distinct species (by eBird name) matching each condition. */
async function speciesCounts(area, conditions) {
  const columns = Object.entries(conditions).map(
    ([key, condition]) =>
      `COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE ${condition}) AS "${key}"`
  );
  const [row] = await select(
    `SELECT ${columns.join(", ")} FROM merges WHERE ${areaFilter(area.start, area.end)}`,
    area
  );
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]));
}

/**
 * Rows for the IUCN / endemic / conservation-concern tables: one per species,
 * with the share of complete checklists reporting it and its latest record.
 * `filter` and `region` are fixed SQL written in the controller, never input.
 */
async function speciesTable(area, { filter, region }) {
  const where = areaFilter(area.start, area.end);
  const rows = await select(
    `WITH area AS MATERIALIZED (
       SELECT "indiaChecklistScientificName", "indiaChecklistCommonName", "uniqueValue",
              "iucnCategory", "endemicRegion", "soibConcernStatus", "allSpeciesReported",
              "samplingEventIdentifier", "groupIdentifier", "observationDate"
       FROM merges WHERE ${where}
     ),
     lists AS (
       SELECT COUNT(DISTINCT ${GROUP_ID}) AS total
       FROM area WHERE "allSpeciesReported" = '1'
     ),
     per_list AS (
       SELECT DISTINCT ON ("indiaChecklistScientificName", ${GROUP_ID})
              "indiaChecklistScientificName" AS sci,
              "indiaChecklistCommonName" AS common,
              "uniqueValue" AS uv,
              ${region} AS region,
              "allSpeciesReported" AS complete,
              "samplingEventIdentifier" AS sample,
              ${OBS_DATE} AS day
       FROM area WHERE ${filter}
       ORDER BY "indiaChecklistScientificName", ${GROUP_ID}, ${OBS_DATE} DESC,
                "allSpeciesReported" DESC, "samplingEventIdentifier"
     ),
     latest AS (
       SELECT DISTINCT ON (sci) sci, sample, day FROM per_list ORDER BY sci, day DESC, sample
     ),
     reported AS (
       SELECT sci, COUNT(*) FILTER (WHERE complete = '1') AS n FROM per_list GROUP BY sci
     ),
     species AS (
       SELECT DISTINCT ON (uv) uv, sci, common, region FROM per_list ORDER BY uv, day DESC
     )
     SELECT s.region, s.sci, s.common, s.uv, r.n, lists.total,
            l.sample, TO_CHAR(l.day, 'DD-MM-YYYY') AS day
     FROM species s
     JOIN latest l ON l.sci IS NOT DISTINCT FROM s.sci
     JOIN reported r ON r.sci IS NOT DISTINCT FROM s.sci
     CROSS JOIN lists
     ORDER BY s.uv`,
    area
  );

  return rows.map((row) => {
    const share = Math.round((Number(row.n) / Number(row.total)) * 100);
    return {
      region: row.region,
      indiaChecklistScientificName: row.sci,
      indiaChecklistCommonName: row.common,
      uniqueValue: row.uv,
      percentage: Number.isNaN(share) ? "0%" : `${share}%`,
      samplingEventIdentifier: row.sample,
      observationDate: row.day,
    };
  });
}

/** Ten species reported on the largest share of complete checklists. */
async function mostCommonSpecies(area) {
  const where = areaFilter(area.start, area.end);
  const rows = await select(
    `WITH lists AS (
       SELECT COUNT(DISTINCT ${GROUP_ID}) AS total
       FROM merges WHERE ${where} AND "allSpeciesReported" = '1'
     ),
     per_list AS (
       SELECT DISTINCT "indiaChecklistScientificName" AS sci,
              "indiaChecklistCommonName" AS common, "uniqueValue" AS uv,
              "allSpeciesReported" AS complete, category, ${GROUP_ID} AS list_id
       FROM merges WHERE ${where} AND ${SPECIES}
     ),
     reported AS (
       SELECT sci, COUNT(*) FILTER (WHERE complete = '1') AS n FROM per_list GROUP BY sci
     ),
     species AS (
       SELECT DISTINCT ON (uv) uv, sci, common FROM per_list ORDER BY uv
     )
     SELECT s.sci, s.common, r.n, lists.total
     FROM species s
     JOIN reported r ON r.sci IS NOT DISTINCT FROM s.sci
     CROSS JOIN lists
     ORDER BY r.n DESC, s.uv
     LIMIT 10`,
    area
  );

  return rows.map((row) => {
    const count = Number(row.n);
    const share = Math.round((count / Number(row.total)) * 100);
    return {
      indiaChecklistScientificName: row.sci,
      indiaChecklistCommonName: row.common,
      count: count || undefined,
      percentage: count && !Number.isNaN(share) ? share : "0",
    };
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Month-by-month reporting of the ten most reported migratory species. */
async function seasonalChart(area) {
  const where = areaFilter(area.start, area.end);
  const month = `CAST(SUBSTRING("observationDate" FROM 4 FOR 2) AS int)`;
  const [listRows, birdRows] = [
    await select(
      `SELECT ${month} AS month, COUNT(DISTINCT (${GROUP_ID}, "observationDate")) AS n
       FROM merges WHERE ${where} AND "allSpeciesReported" = '1' GROUP BY 1`,
      area
    ),
    await select(
      `WITH per_month AS (
         SELECT "indiaChecklistCommonName" AS common,
                MIN("indiaChecklistScientificName") AS sci, ${month} AS month,
                COUNT(DISTINCT ("indiaChecklistScientificName", ${GROUP_ID}, "uniqueValue",
                                "observationDate", "migratoryStatusWithinIndia")) AS n
         FROM merges
         WHERE ${where} AND ${SPECIES} AND "allSpeciesReported" = '1'
           AND "indiaChecklistCommonName" IS NOT NULL
           AND COALESCE("migratoryStatusWithinIndia", '') !~ '(Resident|Uncertain)'
         GROUP BY 1, 3
       ),
       top AS (
         SELECT common, SUM(n) AS total FROM per_month
         GROUP BY common ORDER BY total DESC, common LIMIT 10
       )
       SELECT p.common, p.sci, p.month, p.n FROM per_month p
       JOIN top t USING (common) ORDER BY t.total DESC, p.common`,
      area
    ),
  ];

  const listsByMonth = MONTHS.map(() => 0);
  listRows.forEach((row) => { listsByMonth[row.month - 1] = Number(row.n); });
  if (listsByMonth.includes(0)) return { msg: "denominator is zero" };

  const birds = new Map();
  birdRows.forEach((row) => {
    if (!birds.has(row.common)) {
      birds.set(row.common, { sci: row.sci, counts: MONTHS.map(() => 0) });
    }
    birds.get(row.common).counts[row.month - 1] = Number(row.n);
  });
  const monthTotals = MONTHS.map((_, i) =>
    [...birds.values()].reduce((sum, bird) => sum + bird.counts[i], 0)
  );

  return [...birds].map(([common, bird]) => ({
    indiaChecklistScientificName: bird.sci,
    indiaChecklistCommonName: common,
    monthlyData: MONTHS.map((name, i) => ({
      month: name,
      count: bird.counts[i],
      percentage: monthTotals[i] === 0
        ? "0%"
        : `${((bird.counts[i] / listsByMonth[i]) * 100).toFixed(1)}%`,
    })),
  }));
}

/** Observations, lists, hours and observers for the area. */
async function effortDetails(area) {
  const where = areaFilter(area.start, area.end);
  const [totals] = await select(
    `SELECT COUNT(*) AS observations,
            COUNT(DISTINCT "samplingEventIdentifier") AS lists,
            COUNT(DISTINCT ${GROUP_ID}) AS unique_lists,
            COUNT(DISTINCT "observerId")
              + COALESCE(BOOL_OR("observerId" IS NULL), false)::int AS observers
     FROM merges WHERE ${where}`,
    area
  );
  const [time] = await select(
    `SELECT COALESCE(SUM(CAST(NULLIF(SUBSTRING("durationMinutes" FROM '^[0-9]+'), '') AS bigint)), 0) AS minutes
     FROM (SELECT DISTINCT "groupIdentifier", "durationMinutes" FROM merges WHERE ${where}) t`,
    area
  );
  return {
    numberOfObservations: Number(totals.observations),
    numberOfList: totals.lists,
    numberOfUniqueLists: totals.unique_lists,
    totalNumberOfHours: Math.floor(Number(time.minutes) / 60),
    totalNumberOfObservers: Number(totals.observers),
  };
}

/** Cumulative species total by the year each species was first recorded. */
async function speciesByFirstYear(area) {
  const rows = await select(
    `SELECT year, SUM(COUNT(*)) OVER (ORDER BY year) AS total
     FROM (
       SELECT MIN(CAST(RIGHT("observationDate", 4) AS int)) AS year
       FROM merges
       WHERE ${areaFilter()} AND ${SPECIES} AND "eBirdScientificName" IS NOT NULL
         AND CAST(RIGHT("observationDate", 4) AS int) >= 1900
       GROUP BY "eBirdScientificName"
     ) first_seen
     GROUP BY year ORDER BY year`,
    { wkt: area.wkt }
  );
  return rows.map((row) => [row.year, Number(row.total)]);
}

module.exports = {
  speciesCounts,
  speciesTable,
  mostCommonSpecies,
  seasonalChart,
  effortDetails,
  speciesByFirstYear,
};
