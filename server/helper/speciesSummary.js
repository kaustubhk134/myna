// Report queries that let the database do the counting, so that one row per species
// is sent to the server instead of every list and sighting.
const Sequelize = require("sequelize");
const db = require("../config/db");
const merge = require("../models/birdsData");

const COMPLETE = `"allSpeciesReported" = '1'`;
// OLD: converted the text to a date on every row
// const DAY = `TO_DATE("observationDate", 'DD-MM-YYYY')`;
// NEW: the column is already a date
const DAY = `"observationDate"`;

// Sequelize writes the inner query, so filters (district, dates, map shape)
// are built and escaped exactly as they are for findAll.
const groupedSql = (attributes, where, group) =>
  db.getQueryInterface().queryGenerator
    .selectQuery(merge.getTableName(), { attributes, where, group, tableAs: merge.name }, merge)
    .replace(/;$/, "");

const select = (sql) => db.query(sql, { type: Sequelize.QueryTypes.SELECT });

const countCompleteLists = async (where) => {
  const [row] = await merge.findAll({
    attributes: [[Sequelize.literal(`COUNT(DISTINCT "groupIdentifier") FILTER (WHERE ${COMPLETE})`), "total"]],
    where,
    raw: true,
  });
  return Number(row.total);
};

const percentOf = (count, total) => Math.round((count / total) * 100);

// One row per species: share of complete lists and the latest checklist it was seen on.
// listWhere selects the lists to compare against, speciesWhere the sightings to report.
async function latestSightings(listWhere, speciesWhere, regionColumn) {
  const total = await countCompleteLists(listWhere);
  const columns = [regionColumn, "indiaChecklistScientificName", "indiaChecklistCommonName", "uniqueValue"];
  const names = columns.map((c) => `"${c}"`).join(", ");

  // one row per species and list; a list counts as complete if its latest entry is
  const perList = groupedSql(
    [
      ...columns,
      "groupIdentifier",
      [Sequelize.literal(`(array_agg(${COMPLETE} ORDER BY ${DAY} DESC, "allSpeciesReported"))[1]`), "complete"],
      [Sequelize.literal(`MAX(${DAY})`), "day"],
      [Sequelize.literal(`(array_agg("samplingEventIdentifier" ORDER BY ${DAY} DESC, "allSpeciesReported", "samplingEventIdentifier"))[1]`), "checklist"],
    ],
    speciesWhere,
    [...columns, "groupIdentifier"]
  );
  const rows = await select(`
    SELECT ${names},
           COUNT(*) FILTER (WHERE "complete") AS "lists",
           TO_CHAR(MAX("day"), 'DD-MM-YYYY') AS "observationDate",
           (array_agg("checklist" ORDER BY "day" DESC, "groupIdentifier"))[1] AS "samplingEventIdentifier"
    FROM (${perList}) AS per_list
    GROUP BY ${names}
    ORDER BY ${names}`);

  const unique = new Map();
  rows.forEach((row) => {
    if (!unique.has(row.uniqueValue)) unique.set(row.uniqueValue, row);
  });
  return [...unique.values()].map((row) => {
    const percentage = percentOf(Number(row.lists), total);
    return { ...row, percentage: isNaN(percentage) ? "0%" : percentage + "%" };
  });
}

// The ten species found on the largest share of complete lists.
// extraListColumns keeps counts equal for queries that also grouped by those columns.
async function mostCommon(listWhere, speciesWhere, extraListColumns = []) {
  const total = await countCompleteLists(listWhere);
  const columns = ["indiaChecklistScientificName", "indiaChecklistCommonName", "uniqueValue"];
  const names = columns.map((c) => `"${c}"`).join(", ");

  const perList = groupedSql(
    [...columns, [Sequelize.literal(`bool_or(${COMPLETE})`), "complete"]],
    speciesWhere,
    [...columns, "groupIdentifier", ...extraListColumns]
  );
  const rows = await select(`
    SELECT ${names}, COUNT(*) FILTER (WHERE "complete") AS "lists"
    FROM (${perList}) AS per_list
    GROUP BY ${names}
    ORDER BY ${names}`);

  const counts = {};
  const unique = new Map();
  rows.forEach((row) => {
    const bird = row.indiaChecklistScientificName;
    if (Number(row.lists)) counts[bird] = (counts[bird] || 0) + Number(row.lists);
    if (!unique.has(row.uniqueValue)) unique.set(row.uniqueValue, row);
  });
  return [...unique.values()]
    .map(({ indiaChecklistScientificName, indiaChecklistCommonName }) => {
      const count = counts[indiaChecklistScientificName];
      const percentage = percentOf(count, total);
      return {
        indiaChecklistScientificName,
        indiaChecklistCommonName,
        count,
        percentage: isNaN(percentage) ? "0" : percentage,
      };
    })
    .sort((a, b) => parseInt(b.percentage) - parseInt(a.percentage))
    .slice(0, 10);
}

module.exports = { latestSightings, mostCommon };
