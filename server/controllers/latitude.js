const { stat } = require("fs");
const Kinnaur = require("../models/birdsData");
const { latestSightings, mostCommon } = require("../helper/speciesSummary");
const Sequelize = require("sequelize");
const { count } = require("console");
const fs = require("fs");
const { Op } = require("sequelize");
const DOMParser = require("xmldom").DOMParser;
const tj = require("@mapbox/togeojson");
const { toKml } = require("tokml");
const path = require("path");
const { getCipherInfo } = require("crypto");
const { constrainedMemory } = require("process");
const moment = require('moment');
const { getDataEndDate } = require("../helper/dataEndDate");
const { geojsonToWkt } = require("../helper/geojsonToWkt");
const { buildAreaFilter } = require("../helper/areaFilter");
const { sendUploadedAreaSection } = require("../helper/uploadedAreaReport");
const db = require("../config/db");


function readFileAsync(filePath, encoding) {
  return new Promise((resolve, reject) => {
    fs.readFile(filePath, encoding, (err, data) => {
      if (err) {
        reject(err);
      } else {
        resolve(data);
      }
    });
  });
}

async function getMonthlyData(birds, scientificName, frequency, getMonth) {
  const frequencyCount = birds.reduce((acc, bird) => {
    const month = getMonth(bird.observationDate);
    acc[month] = (acc[month] || 0) + 1;
    return acc;
  }, {});

  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const monthlyData = months.map((month) => {
    const count = frequencyCount[month] || 0;
    const percentage = ((count / frequency) * 100).toFixed(0) + "%";
    return { month, count, percentage };
  });

  return monthlyData;
}

// Distinct species matching a condition, so that one query can return many counts.
// Conditions must be fixed text, never request input: they are inserted as raw SQL.
const countSpeciesWhere = (condition, alias) => [
  Sequelize.literal(`COUNT(DISTINCT "eBirdScientificName") FILTER (WHERE ${condition})`),
  alias,
];
const SPECIES_CATEGORIES = `"category" IN ('species', 'issf', 'domestic')`;
const NAME_WITHOUT_DIGITS = `regexp_replace("eBirdScientificName", '\\d+', '', 'g') = "eBirdScientificName"`;

const UserController = {
  async count1(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "count1")) return;
    const filePath = req.file.buffer;
    const fileData = filePath.toString("utf-8");
    try {
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const categories = [
        "Vulnerable",
        "Critically Endangered",
        "Near Threatened",
        "Endangered",
      ];
      const start = req.query.start || false;
      const end = req.query.end || false;
      // console.log("entered84");

      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // console.log("entered104");

      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      console.log("entered105");
      const counts = {};
      const obj = {};

      // OLD: one query per count (the species total was never used in the response)
      // const count = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     category: ["species", "issf", "domestic"],
      //     eBirdScientificName: {
      //       [Op.not]: null,
      //     },
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      // for (const category of categories) {
      //   const count = await Kinnaur.count({
      //     distinct: true,
      //     col: "eBirdScientificName",
      //     where: {
      //       iucnCategory: category,
      //       [Sequelize.Op.and]: arr1,
      //       eBirdScientificName: Sequelize.where(
      //         Sequelize.fn(
      //           "regexp_replace",
      //           Sequelize.col("eBirdScientificName"),
      //           "\\d+",
      //           "",
      //           "g"
      //         ),
      //         "=",
      //         Sequelize.col("eBirdScientificName")
      //       ),
      //     },
      //   });
      //   counts[category] = count;
      // }
      // NEW: one query returns every count
      const [row] = await Kinnaur.findAll({
        attributes: categories.map((category) =>
          countSpeciesWhere(
            `"iucnCategory" = '${category}' AND ${NAME_WITHOUT_DIGITS}`,
            category
          )
        ),
        where: { [Op.and]: arr1 },
        raw: true,
      });
      for (const category of categories) {
        counts[category] = Number(row[category]);
      }
      obj["iucnRedListCategoriesCount"] = counts;
      res.json(obj);
    } catch (error) {
      res.status(500).send({ error: error });
    }
  },

  async count2(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "count2")) return;
    const filePath = req.file.buffer;
    const fileData = filePath.toString("utf-8");
    try {
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const categories = [
        "Vulnerable",
        "Critically Endangered",
        "Near Threatened",
        "Endangered",
      ];
      const start = req.query.start || false;
      const end = req.query.end || false;

      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);

      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      const counts = {};
      const obj = {};
      // OLD: one query per count
      // const citesAppendixI = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     citesAppendix: "Appendix I",
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      //
      // const citesAppendixII = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     citesAppendix: "Appendix II",
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      //
      // const cmsAppendixI = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     cmsAppendix: "Appendix I",
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      //
      // const cmsAppendixII = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     cmsAppendix: "Appendix II",
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      // const highConcern = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     soibConcernStatus: "High",
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      //
      // const moderateConcern = await Kinnaur.count({
      //   distinct: true,
      //   col: "eBirdScientificName",
      //   where: {
      //     soibConcernStatus: "Moderate",
      //     [Sequelize.Op.and]: arr1,
      //   },
      // });
      // NEW: one query returns every count
      const [row] = await Kinnaur.findAll({
        attributes: [
          countSpeciesWhere(`"citesAppendix" = 'Appendix I'`, "citesAppendixI"),
          countSpeciesWhere(`"citesAppendix" = 'Appendix II'`, "citesAppendixII"),
          countSpeciesWhere(`"cmsAppendix" = 'Appendix I'`, "cmsAppendixI"),
          countSpeciesWhere(`"cmsAppendix" = 'Appendix II'`, "cmsAppendixII"),
          countSpeciesWhere(`"soibConcernStatus" = 'High'`, "highConcern"),
          countSpeciesWhere(`"soibConcernStatus" = 'Moderate'`, "moderateConcern"),
        ],
        where: { [Op.and]: arr1 },
        raw: true,
      });
      const citesAppendixI = Number(row.citesAppendixI);
      const citesAppendixII = Number(row.citesAppendixII);
      const cmsAppendixI = Number(row.cmsAppendixI);
      const cmsAppendixII = Number(row.cmsAppendixII);
      const highConcern = Number(row.highConcern);
      const moderateConcern = Number(row.moderateConcern);

      const cms1 = {};
      const cms2 = {};
      cms1["species"] = "Appendix I";
      cms1["count"] = cmsAppendixI;
      cms2["species"] = "Appendix II";
      cms2["count"] = cmsAppendixII;
      const cities1 = {};
      const cities2 = {};
      cities1["species"] = "Appendix I";
      cities1["count"] = citesAppendixI;
      cities2["species"] = "Appendix II";
      cities2["count"] = citesAppendixII;
      const soibConcern1 = {};
      const soibConcern2 = {};
      soibConcern1["species"] = "Moderate Priority";
      soibConcern1["count"] = moderateConcern;
      soibConcern2["species"] = "High Priority";
      soibConcern2["count"] = highConcern;
      obj["soibConservationConcernSpecies"] = [];
      obj["soibConservationConcernSpecies"].push(soibConcern1, soibConcern2);
      obj["citesAppendixSpecies"] = [];
      obj["citesAppendixSpecies"].push(cities1, cities2);
      obj["cmsAppendixSpecies"] = [];
      obj["cmsAppendixSpecies"].push(cms1, cms2);
      res.json(obj);
    } catch (error) {
      res.status(500).send({ error: error });
    }
  },

  async count3(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "count3")) return;
    const filePath = req.file.buffer;
    const fileData = filePath.toString("utf-8");

    try {
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);

      const categories = [
        "Vulnerable",
        "Critically Endangered",
        "Near Threatened",
        "Endangered",
      ];
      const start = req.query.start || false;
      const end = req.query.end || false;

      // Create conditions for geographic filter
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);

      // Add date filter if `start` and `end` are provided
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range

      // OLD: one query per count, run in parallel
      // // Perform queries sequentially and build the response
      // const [total, migrate, soib, scheduleI, indiaEndemic, iucnCounts] = await Promise.all([
      //   // Total count of distinct eBirdScientificName
      //   Kinnaur.count({
      //     distinct: true,
      //     col: "eBirdScientificName",
      //     where: {
      //       category: ["species", "issf", "domestic"],
      //       [Sequelize.Op.and]: arr1,
      //     },
      //   }),
      //
      //   // Count of migratory species excluding Resident and Uncertain
      //   Kinnaur.count({
      //     distinct: true,
      //     col: "eBirdScientificName",
      //     where: {
      //       migratoryStatusWithinIndia: {
      //         [Op.notRegexp]: "(Resident|Uncertain)",
      //       },
      //       category: ["species", "issf", "domestic"],
      //       eBirdScientificName: {
      //         [Op.not]: null,
      //       },
      //       [Sequelize.Op.and]: arr1,
      //     },
      //   }),
      //
      //   // Count of species with soibConcernStatus as 'High'
      //   Kinnaur.count({
      //     distinct: true,
      //     col: "eBirdScientificName",
      //     where: {
      //       soibConcernStatus: "High",
      //       [Sequelize.Op.and]: arr1,
      //       category: ["species", "issf", "domestic"],
      //       eBirdScientificName: {
      //         [Op.not]: null,
      //       },
      //     },
      //   }),
      //
      //   // Count of species listed in Schedule-I
      //   Kinnaur.count({
      //     distinct: true,
      //     col: "eBirdScientificName",
      //     where: {
      //       wpaSchedule: "Schedule-I",
      //       [Sequelize.Op.and]: arr1,
      //     },
      //   }),
      //
      //   // Count of species endemic to India
      //   Kinnaur.count({
      //     distinct: true,
      //     col: "eBirdScientificName",
      //     where: {
      //       indiaEndemic: "Yes",
      //       [Sequelize.Op.and]: arr1,
      //       category: ["species", "issf", "domestic"],
      //       eBirdScientificName: {
      //         [Op.not]: null,
      //       },
      //     },
      //   }),
      //
      //   // Count of species based on IUCN categories
      //   Promise.all(
      //     categories.map((category) =>
      //       Kinnaur.count({
      //         distinct: true,
      //         col: "eBirdScientificName",
      //         where: {
      //           iucnCategory: category,
      //           [Sequelize.Op.and]: arr1,
      //           eBirdScientificName: Sequelize.where(
      //             Sequelize.fn(
      //               "regexp_replace",
      //               Sequelize.col("eBirdScientificName"),
      //               "\\d+",
      //               "",
      //               "g"
      //             ),
      //             "=",
      //             Sequelize.col("eBirdScientificName")
      //           ),
      //         },
      //       })
      //     )
      //   ),
      // ]);
      // NEW: one query returns every count
      const [row] = await Kinnaur.findAll({
        attributes: [
          countSpeciesWhere(SPECIES_CATEGORIES, "total"),
          countSpeciesWhere(
            `"migratoryStatusWithinIndia" !~ '(Resident|Uncertain)' AND ${SPECIES_CATEGORIES}`,
            "migrate"
          ),
          countSpeciesWhere(`"soibConcernStatus" = 'High' AND ${SPECIES_CATEGORIES}`, "soib"),
          countSpeciesWhere(`"wpaSchedule" = 'Schedule-I'`, "scheduleI"),
          countSpeciesWhere(`"indiaEndemic" = 'Yes' AND ${SPECIES_CATEGORIES}`, "indiaEndemic"),
          ...categories.map((category) =>
            countSpeciesWhere(
              `"iucnCategory" = '${category}' AND ${NAME_WITHOUT_DIGITS}`,
              category
            )
          ),
        ],
        where: { [Op.and]: arr1 },
        raw: true,
      });
      const total = Number(row.total);
      const migrate = Number(row.migrate);
      const soib = Number(row.soib);
      const scheduleI = Number(row.scheduleI);
      const indiaEndemic = Number(row.indiaEndemic);
      const iucnCounts = categories.map((category) => Number(row[category]));

      // Sum of counts for IUCN categories
      const iucnRedList =
        // iucnCounts[0] + iucnCounts[1] + iucnCounts[2] + iucnCounts[3];
        iucnCounts[0] + iucnCounts[1] + iucnCounts[3];


      // Build the response object
      const response = {
        total,
        migrate,
        soibHighPriority: soib,
        scheduleI,
        indiaEndemic,
        iucnRedList,
      };

      res.json(response);
    } catch (error) {
      console.error("Error processing the file", error);
      res.status(500).send("Error processing the file");
    }

  },

  // async graph(req, res) {
  //   const filePath = req.file.buffer;
  //   const start = '1900-01-01';
  //   const end = req.query.end || '2024-05-31';
  //   const startYear = new Date(start);
  //   const endYear = new Date(end);
  //   const fileData = filePath.toString("utf-8");
  //   // Parse the GeoJSON data
  //   const geojson = JSON.parse(fileData);

  //   const polygonCoords = geojson.features[0].geometry.coordinates[0];
  //   const firstPoint = polygonCoords[0];
  //   const lastPoint = polygonCoords[polygonCoords.length - 1];
  //   if (firstPoint[0] !== lastPoint[0] || firstPoint[1] !== lastPoint[1]) {
  //     polygonCoords.push(firstPoint); // Add the first point to close the loop
  //   }
  //   const polygonText = `POLYGON((${polygonCoords
  //     .map((point) => point.join(" "))
  //     .join(", ")}))`;
   
  //   const arr1 = [
  //     Sequelize.where(
  //       Sequelize.fn(
  //         "ST_Within",
  //         Sequelize.fn(
  //           "ST_SetSRID",
  //           Sequelize.fn(
  //             "ST_MakePoint",
  //             Sequelize.col("longitude"),
  //             Sequelize.col("latitude")
  //           ),
  //           4326
  //         ),
  //         Sequelize.fn("ST_GeomFromText", polygonText, 4326)
  //       ),
  //       true
  //     ),
  //   ];
  //   if (start && end) {
  //     arr1.push(
  //       Sequelize.where(
  //         Sequelize.fn(
  //           "TO_DATE",
  //           Sequelize.col("observationDate"),
  //           "DD-MM-YYYY"
  //         ),
  //         {
  //           [Op.between]: [start, end], // Filter by date range
  //         }
  //       )
  //     );
  //   }
  //   let years = Array.from(
  //     { length: endYear.getFullYear() - startYear.getFullYear() + 1 },
  //     (_, i) => startYear.getFullYear() + i
  //   );
  
  //   const results = {};
  
  //   try { 
  //     for (let i = 0; i < years.length; i++) {
  //       const currentYear = years[i];
  
  //       const upToCurrentYear = years.slice(0, i + 1);
  
  //       const yearConditions = upToCurrentYear.map(year => `%${year}%`);
  
  //       const data = await Kinnaur.findAll({
  //         attributes: [
  //           [Sequelize.fn('DISTINCT', Sequelize.col('eBirdScientificName')), 'eBirdScientificName']
  //         ],
  //         where: {
  //           [Op.and]: arr1,
  //           category: ["species", "issf", "domestic"],
  //           eBirdScientificName: { 
  //             [Sequelize.Op.not]: null,
  //           },
  //           [Sequelize.Op.or]: yearConditions.map(year => ({
  //             observationDate: {
  //               [Sequelize.Op.like]: year, 
  //             },
  //           })),
  //         },
  //         raw: true,
  //       });
  
    
  //       const count = data.length;
  //       if (count === 0) {
  
  //         years = years.filter(year => year !== currentYear);
  //         i--; 
  //       } else if (count > 0) {
  //         const added =  Object.values(results).includes(count);
  //         if(added){
  //           years = years.filter(year => year !== currentYear);
  //         i--; 
  //         } else if(!added){
  //           results[currentYear] = count; 

  //         }
  //       }
  //     }
  
  //     res.json(results);
  //   } catch (error) {
  //     console.error("Error fetching species count by year:", error);
  //     res.status(500).send("Error fetching data.");
  //   }
  // },

 

  async graph(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "graph")) return;
    const fileData = req.file.buffer.toString("utf-8");
    const geojson = JSON.parse(fileData);
  
    const polygonText = geojsonToWkt(geojson);
  
    const start = req.query.start || '01-01-1900';
    const end = req.query.end || getDataEndDate();
  
    const parseDate = (dateStr) => {
      const m = moment(dateStr, ['MM-DD-YYYY', 'DD-MM-YYYY'], true);
      return m.isValid() ? m : null;
    };
  
    const startMoment = parseDate(start);
    const endMoment = parseDate(end);
  
    if (!startMoment || !endMoment) {
      return res.status(400).send("Invalid date format. Use DD-MM-YYYY.");
    }
  
    const startYear = startMoment.year();
    const endYear = endMoment.year();
  
    try {
      // OLD: loaded every matching observation into Node, then found first years in JS
      // const allData = await Kinnaur.findAll({
      //   attributes: ['eBirdScientificName', 'observationDate'],
      //   where: {
      //     category: ["species", "issf", "domestic"],
      //     eBirdScientificName: { [Op.not]: null },
      //     [Op.and]: [
      //       Sequelize.where(
      //         Sequelize.fn(
      //           "ST_Within",
      //           Sequelize.col("geom"),
      //           Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      //         ),
      //         true
      //       )
      //     ]
      //   },
      //   raw: true
      // });
      // NEW: one row per species, using the shared area filter
      const arr1 = buildAreaFilter(polygonText, start, end);
      const allData = await Kinnaur.findAll({
        attributes: [
          "eBirdScientificName",
          [Sequelize.fn("MIN", Sequelize.col("samplingEventDate")), "firstSeen"],
        ],
        where: {
          category: ["species", "issf", "domestic"],
          eBirdScientificName: { [Op.not]: null },
          [Op.and]: arr1,
        },
        group: ["eBirdScientificName"],
        raw: true,
      });

      const firstSeenMap = new Map();

      for (const { eBirdScientificName, firstSeen } of allData) {
        // OLD: the database returned DD-MM-YYYY
        // const parsed = moment(observationDate, 'DD-MM-YYYY', true);
        // NEW: the database returns YYYY-MM-DD
        // const parsed = moment(observationDate, 'YYYY-MM-DD', true);
        const parsed = moment(firstSeen);
        if (!parsed.isValid()) continue;

        const year = parsed.year();
        if (year >= 1900) {
          const current = firstSeenMap.get(eBirdScientificName);
          if (!current || year < current) {
            firstSeenMap.set(eBirdScientificName, year);
          }
        }
      }
  
      const result = {};
      for (const year of firstSeenMap.values()) {
        result[year] = (result[year] || 0) + 1;
      }
  
      const sortedYears = Object.keys(result).map(Number).sort((a, b) => a - b);
      const cumulativeResult = {};
      let cumulativeCount = 0;
  
      for (const year of sortedYears) {
        cumulativeCount += result[year];
        cumulativeResult[year] = cumulativeCount;
      }
  
      const filteredResult = Object.fromEntries(
        Object.entries(cumulativeResult).filter(([year]) => {
          const numYear = Number(year);
          return numYear >= startYear && numYear <= endYear;
        })
      );
  
      res.json(filteredResult);
    } catch (err) {
      console.error(err);
      res.status(500).send("Error fetching data.");
    }
  },
  
  
  async soibConcernStatus(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "soibConcernStatus")) return;
    const filePath = req.file.buffer;
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      // OLD: fetched every list and sighting, then counted them here
      // const groupIdentifier = await Kinnaur.findAll({
      //   attributes: [
      //     "soibConcernStatus",
      //     "allSpeciesReported",

      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // [
      //     //   Sequelize.literal(`
      //     //     CASE
      //     //       WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //       THEN "samplingEventIdentifier"
      //     //       ELSE "groupIdentifier"
      //     //     END
      //     //   `),
      //     //   "groupIdentifier", 
      //     // ],
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     [Op.and]: arr1,
      //   },       
      //   group: [
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // Sequelize.literal(`
      //     //   CASE
      //     //     WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //     THEN "samplingEventIdentifier"
      //     //     ELSE "groupIdentifier"
      //     //   END
      //     // `),
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     "soibConcernStatus",
      //     "allSpeciesReported"],
      //   raw: true,
      // });

      // const results = await Kinnaur.findAll({
      //   attributes: [
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //     "soibConcernStatus",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //     "allSpeciesReported",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // [
      //     //   Sequelize.literal(`
      //     //     CASE
      //     //       WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //       THEN "samplingEventIdentifier"
      //     //       ELSE "groupIdentifier"
      //     //     END
      //     //   `),
      //     //   "groupIdentifier",
      //     // ],
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],

      //   where: {
      //     iucnCategory: {
      //       [Sequelize.Op.in]: [
      //         "Vulnerable",
      //         "Critically Endangered",
      //         "Near Threatened",
      //         "Endangered",
      //         "Least Concern",
      //       ],
      //     },
      //     [Op.and]: arr1,          
      //     soibConcernStatus: "High",
      //   },
      //   group: [
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // Sequelize.literal(`
      //     //   CASE
      //     //       WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //       THEN "samplingEventIdentifier"
      //     //       ELSE "groupIdentifier"
      //     //   END
      //     // `),
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     "soibConcernStatus",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //     "allSpeciesReported"

      //   ],
      //   raw: true,
      // });
      // const scientificNameCounts = {};
      // const maxObservationMap = new Map();
      // const latestObservationsMap = new Map();
      // const uniqueMap = new Map();
      // const arr = [];
      // function formatDate(date) {
      //   const day = date.getDate().toString().padStart(2, '0');
      //   const month = (date.getMonth() + 1).toString().padStart(2, '0');
      //   const year = date.getFullYear();
      //   return `${day}-${month}-${year}`;
      // }
      
      // // Populate the arr with unique groupIdentifiers where allSpeciesReported == "1"
      // // OLD: arr.includes() re-read the whole list for every row, very slow for large districts
      // // groupIdentifier.forEach((result) => {
      // //   if (!arr.includes(result.groupIdentifier) && result.allSpeciesReported == "1") {
      // //     arr.push(result.groupIdentifier);
      // //   }
      // // });
      // // NEW: a Set finds duplicates instantly
      // new Set(
      //   groupIdentifier
      //     .filter((r) => r.allSpeciesReported == "1")
      //     .map((r) => r.groupIdentifier)
      // ).forEach((id) => arr.push(id));
      
      // // Helper function to convert date strings to Date objects
      // function convertDateString(dateStr) {
      //   const [day, month, year] = dateStr.split("-");
      //   return new Date(`${year}-${month}-${day}`);
      // }
      
      // // First pass: Find the maximum observation date for each scientific name
      // results.forEach((entry) => {
      //   const currentDate = convertDateString(entry.observationDate);
      //   const scientificName = entry.indiaChecklistScientificName;
      
      //   if (!maxObservationMap.has(scientificName) || currentDate > maxObservationMap.get(scientificName).date) {
      //     maxObservationMap.set(scientificName, {
      //       date: currentDate,
      //       samplingEventIdentifier: entry.samplingEventIdentifier,
      //       entry: { ...entry, date: currentDate },
      //     });
      //   }
      // });
      
      // // Second pass: Process entries and populate uniqueMap
      // results.forEach((entry) => {
      //   const currentDate = convertDateString(entry.observationDate);
      //   const key = `${entry.groupIdentifier}-${entry.indiaChecklistScientificName}`;
      
      //   if (
      //     !latestObservationsMap.has(key) ||
      //     (latestObservationsMap.has(key) && currentDate > latestObservationsMap.get(key).date)
      //   ) {
      //     latestObservationsMap.set(key, {
      //       date: currentDate,
      //       entry: { ...entry, date: currentDate },
      //     });
      //   }
      // });
      
      // // Filter the array to keep only entries with the latest observation date and allSpeciesReported equal to 1
      // const filteredData = Array.from(latestObservationsMap.values()).map((obj) => obj.entry);
      
      // filteredData.forEach((result) => {
      //   const birdScientificName = result.indiaChecklistScientificName;
      
      //   // Count the scientific name only if allSpeciesReported is 1
      //   if (result.allSpeciesReported == "1") {
      //     if (scientificNameCounts.hasOwnProperty(birdScientificName)) {
      //       scientificNameCounts[birdScientificName]++;
      //     } else {
      //       scientificNameCounts[birdScientificName] = 1;
      //     }
      //   }
      
      //   // Add the entry to uniqueMap
      //   const key = result.uniqueValue;
      //   if (!uniqueMap.has(key)) {
      //     const latestObservationDate = maxObservationMap.get(birdScientificName).date;
      //     uniqueMap.set(key, { ...result, latestObservationDate });
      //   }
      // });
      
      // // Prepare the output array
      // const uniqueArray = Array.from(uniqueMap.values());
      // const newArray = uniqueArray.map((ele) => {
      //   const bird = ele.indiaChecklistScientificName;
      //   const latestObservationDate = formatDate(maxObservationMap.get(bird).date);
      //   const samplingEventIdentifier = maxObservationMap.get(bird).samplingEventIdentifier;

      
      //   return {
      //     region: ele.iucnCategory,
      //     indiaChecklistScientificName: ele.indiaChecklistScientificName,
      //     indiaChecklistCommonName: ele.indiaChecklistCommonName,
      //     uniqueValue: ele.uniqueValue,
      //     percentage: isNaN(Math.round((scientificNameCounts[bird] / arr.length) * 100))
      //       ? "0%"
      //       : Math.round((scientificNameCounts[bird] / arr.length) * 100) + "%",
      //     samplingEventIdentifier: samplingEventIdentifier,
      //     observationDate: latestObservationDate,
      //   };
      // });

      // const sortedArray = newArray.sort((a, b) => {
      //   const uniqueValueA = parseInt(a.uniqueValue, 10);
      //   const uniqueValueB = parseInt(b.uniqueValue, 10);

      //   if (uniqueValueA < uniqueValueB) {
      //     return -1;
      //   }
      //   if (uniqueValueA > uniqueValueB) {
      //     return 1;
      //   }
      //   return 0;
      // });

      // res.send(sortedArray);
      // NEW: the database counts and returns one row per species (helper/speciesSummary.js)
      const species = await latestSightings(
        { [Op.and]: arr1 },
        { iucnCategory: { [Sequelize.Op.in]: ["Vulnerable", "Critically Endangered", "Near Threatened", "Endangered", "Least Concern"] }, [Op.and]: arr1, soibConcernStatus: "High" },
        "iucnCategory"
      );
      const sortedArray = species
        .map((s) => ({
          indiaChecklistScientificName: s.indiaChecklistScientificName,
          indiaChecklistCommonName: s.indiaChecklistCommonName,
          uniqueValue: s.uniqueValue,
          percentage: s.percentage,
          samplingEventIdentifier: s.samplingEventIdentifier,
          observationDate: s.observationDate,
        }))
        .sort((a, b) => parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10));
      res.send(sortedArray);
    } catch (error) {
      console.log(error);
      res.send({ error: error.message });
    }
  },

  async iucnRedListSpeicies(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "iucnRedListSpeicies")) return;
    const filePath = req.file.buffer;
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const iucnOrder = {
        "Critically Endangered": 0,
        Endangered: 1,
        Vulnerable: 2,
        "Near Threatened": 3,
      };
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      // OLD: fetched every list and sighting, then counted them here
      // const groupIdentifier = await Kinnaur.findAll({
      //   attributes: [
      //     "allSpeciesReported",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //      // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //      // [
      //      //  Sequelize.literal(`
      //      //    CASE
      //      //      WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //      //      THEN "samplingEventIdentifier"
      //      //      ELSE "groupIdentifier"
      //      //    END
      //      //  `),
      //      //  "groupIdentifier", 
      //      // ],
      //      // NEW: use the column directly
      //      "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     [Op.and]: arr1,
      //   },
      //   group: [
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // Sequelize.literal(`
      //     //   CASE
      //     //     WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //     THEN "samplingEventIdentifier"
      //     //     ELSE "groupIdentifier"
      //     //   END
      //     // `),
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     "allSpeciesReported"],
      //   raw: true,
      // });

      // const results = await Kinnaur.findAll({
      //   attributes: [
      //     "iucnCategory",
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //     "allSpeciesReported",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //      // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //      // [
      //      //  Sequelize.literal(`
      //      //    CASE
      //      //      WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //      //      THEN "samplingEventIdentifier"
      //      //      ELSE "groupIdentifier"
      //      //    END
      //      //  `),
      //      //  "groupIdentifier",
      //      // ],
      //      // NEW: use the column directly
      //      "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     iucnCategory: {
      //       [Sequelize.Op.in]: [
      //         "Vulnerable",
      //         "Critically Endangered",
      //         "Near Threatened",
      //         "Endangered",
      //       ],
      //     },
      //     [Op.and]: arr1,
      //   },
      //   group: [
      //     "iucnCategory",
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //      // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //      // Sequelize.literal(`
      //      //  CASE
      //      //      WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //      //      THEN "samplingEventIdentifier"
      //      //      ELSE "groupIdentifier"
      //      //  END
      //      // `),
      //      // NEW: use the column directly
      //      "groupIdentifier",
      //     "allSpeciesReported",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //   ],
      //   raw: true,
      // });
      // const scientificNameCounts = {};
      //   const maxObservationMap = new Map();
      //   const latestObservationsMap = new Map();
      //   const uniqueMap = new Map();
      //   const arr = [];
      //   function formatDate(date) {
      //     const day = date.getDate().toString().padStart(2, '0');
      //     const month = (date.getMonth() + 1).toString().padStart(2, '0');
      //     const year = date.getFullYear();
      //     return `${day}-${month}-${year}`;
      //   }
        
      //   // Populate the arr with unique groupIdentifiers where allSpeciesReported == "1"
      //   // OLD: arr.includes() re-read the whole list for every row, very slow for large districts
      //   // groupIdentifier.forEach((result) => {
      //   //   if (!arr.includes(result.groupIdentifier) && result.allSpeciesReported == "1") {
      //   //     arr.push(result.groupIdentifier);
      //   //   }
      //   // });
      //   // NEW: a Set finds duplicates instantly
      //   new Set(
      //     groupIdentifier
      //       .filter((r) => r.allSpeciesReported == "1")
      //       .map((r) => r.groupIdentifier)
      //   ).forEach((id) => arr.push(id));
        
      //   // Helper function to convert date strings to Date objects
      //   function convertDateString(dateStr) {
      //     const [day, month, year] = dateStr.split("-");
      //     return new Date(`${year}-${month}-${day}`);
      //   }
        
      //   // First pass: Find the maximum observation date for each scientific name
      //   results.forEach((entry) => {
      //     const currentDate = convertDateString(entry.observationDate);
      //     const scientificName = entry.indiaChecklistScientificName;
        
      //     if (!maxObservationMap.has(scientificName) || currentDate > maxObservationMap.get(scientificName).date) {
      //       maxObservationMap.set(scientificName, {
      //         date: currentDate,
      //         samplingEventIdentifier: entry.samplingEventIdentifier,
      //         entry: { ...entry, date: currentDate },
      //       });
      //     }
      //   });
        
      //   // Second pass: Process entries and populate uniqueMap
      //   results.forEach((entry) => {
      //     const currentDate = convertDateString(entry.observationDate);
      //     const key = `${entry.groupIdentifier}-${entry.indiaChecklistScientificName}`;
        
      //     if (
      //       !latestObservationsMap.has(key) ||
      //       (latestObservationsMap.has(key) && currentDate > latestObservationsMap.get(key).date)
      //     ) {
      //       latestObservationsMap.set(key, {
      //         date: currentDate,
      //         entry: { ...entry, date: currentDate },
      //       });
      //     }
      //   });
        
      //   // Filter the array to keep only entries with the latest observation date and allSpeciesReported equal to 1
      //   const filteredData = Array.from(latestObservationsMap.values()).map((obj) => obj.entry);
        
      //   filteredData.forEach((result) => {
      //     const birdScientificName = result.indiaChecklistScientificName;
        
      //     // Count the scientific name only if allSpeciesReported is 1
      //     if (result.allSpeciesReported == "1") {
      //       if (scientificNameCounts.hasOwnProperty(birdScientificName)) {
      //         scientificNameCounts[birdScientificName]++;
      //       } else {
      //         scientificNameCounts[birdScientificName] = 1;
      //       }
      //     }
        
      //     // Add the entry to uniqueMap
      //     const key = result.uniqueValue;
      //     if (!uniqueMap.has(key)) {
      //       const latestObservationDate = maxObservationMap.get(birdScientificName).date;
      //       uniqueMap.set(key, { ...result, latestObservationDate });
      //     }
      //   });
        
      //   // Prepare the output array
      //   const uniqueArray = Array.from(uniqueMap.values());
      //   const newArray = uniqueArray.map((ele) => {
      //     const bird = ele.indiaChecklistScientificName;
      //     const latestObservationDate = formatDate(maxObservationMap.get(bird).date);
      //     const samplingEventIdentifier = maxObservationMap.get(bird).samplingEventIdentifier;

        
      //     return {
      //       region: ele.iucnCategory,
      //       indiaChecklistScientificName: ele.indiaChecklistScientificName,
      //       indiaChecklistCommonName: ele.indiaChecklistCommonName,
      //       uniqueValue: ele.uniqueValue,
      //       percentage: isNaN(Math.round((scientificNameCounts[bird] / arr.length) * 100))
      //         ? "0%"
      //         : Math.round((scientificNameCounts[bird] / arr.length) * 100) + "%",
      //       samplingEventIdentifier: samplingEventIdentifier,
      //       observationDate: latestObservationDate,
      //     };
      //   });
        
      //   // Sort the array based on IUCN category and uniqueValue
      //   const sortedArray = newArray.sort((a, b) => {
      //     const iucnComparison = iucnOrder[a.region] - iucnOrder[b.region];
      //     if (iucnComparison !== 0) {
      //       return iucnComparison;
      //     }
      //     return parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10);
      //   });
        
      //   res.send(sortedArray);
      // NEW: the database counts and returns one row per species (helper/speciesSummary.js)
      const species = await latestSightings(
        { [Op.and]: arr1 },
        { iucnCategory: { [Sequelize.Op.in]: ["Critically Endangered", "Vulnerable", "Near Threatened", "Endangered"] }, [Op.and]: arr1 },
        "iucnCategory"
      );
      const sortedArray = species
        .map((s) => ({
          region: s.iucnCategory,
          indiaChecklistScientificName: s.indiaChecklistScientificName,
          indiaChecklistCommonName: s.indiaChecklistCommonName,
          uniqueValue: s.uniqueValue,
          percentage: s.percentage,
          samplingEventIdentifier: s.samplingEventIdentifier,
          observationDate: s.observationDate,
        }))
        .sort((a, b) =>
          iucnOrder[a.region] - iucnOrder[b.region] || parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10)
        );
      res.send(sortedArray);
    } catch (error) {
      res.send({ error: error.message });
    }
  },
  async endemincSpecies(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "endemincSpecies")) return;
    try {
      const filePath = req.file.buffer;
      const fileData = filePath.toString("utf-8");
      const data = JSON.parse(fileData);
      const polygonText = geojsonToWkt(data);

      const allowedRegions = [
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

      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      // OLD: fetched every list and sighting, then counted them here
      // const groupIdentifier = await Kinnaur.findAll({
      //   attributes: [
      //     "allSpeciesReported",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // [
      //     //   Sequelize.literal(`
      //     //     CASE
      //     //       WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //       THEN "samplingEventIdentifier"
      //     //       ELSE "groupIdentifier"
      //     //     END
      //     //   `),
      //     //   "groupIdentifier", 
      //     // ],
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   group: [
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // Sequelize.literal(`
      //     //   CASE
      //     //     WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //     THEN "samplingEventIdentifier"
      //     //     ELSE "groupIdentifier"
      //     //   END
      //     // `),
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     "allSpeciesReported"],
      //   raw: true,
      // });
      // const results = await Kinnaur.findAll({
      //   attributes: [
      //     "endemicRegion",
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //     "allSpeciesReported",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // [
      //     //   Sequelize.literal(`
      //     //     CASE
      //     //       WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //       THEN "samplingEventIdentifier"
      //     //       ELSE "groupIdentifier"
      //     //     END
      //     //   `),
      //     //   "groupIdentifier",
      //     // ],
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     endemicRegion: {
      //       [Sequelize.Op.in]: allowedRegions,
      //     },
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   group: [
      //     "endemicRegion",
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //      // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //      // Sequelize.literal(`
      //      //  CASE
      //      //      WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //      //      THEN "samplingEventIdentifier"
      //      //      ELSE "groupIdentifier"
      //      //  END
      //      // `),
      //      // NEW: use the column directly
      //      "groupIdentifier",
      //     "allSpeciesReported",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //   ],
      //   raw: true,
      // });
      // const scientificNameCounts = {};
      // const maxObservationMap = new Map();
      // const latestObservationsMap = new Map();
      // const uniqueMap = new Map();
      // const arr = [];
      // function formatDate(date) {
      //   const day = date.getDate().toString().padStart(2, '0');
      //   const month = (date.getMonth() + 1).toString().padStart(2, '0');
      //   const year = date.getFullYear();
      //   return `${day}-${month}-${year}`;
      // }
      
      // // Populate the arr with unique groupIdentifiers where allSpeciesReported == "1"
      // // OLD: arr.includes() re-read the whole list for every row, very slow for large districts
      // // groupIdentifier.forEach((result) => {
      // //   if (!arr.includes(result.groupIdentifier) && result.allSpeciesReported == "1") {
      // //     arr.push(result.groupIdentifier);
      // //   }
      // // });
      // // NEW: a Set finds duplicates instantly
      // new Set(
      //   groupIdentifier
      //     .filter((r) => r.allSpeciesReported == "1")
      //     .map((r) => r.groupIdentifier)
      // ).forEach((id) => arr.push(id));
      
      // // Helper function to convert date strings to Date objects
      // function convertDateString(dateStr) {
      //   const [day, month, year] = dateStr.split("-");
      //   return new Date(`${year}-${month}-${day}`);
      // }
      
      // // First pass: Find the maximum observation date for each scientific name
      // results.forEach((entry) => {
      //   const currentDate = convertDateString(entry.observationDate);
      //   const scientificName = entry.indiaChecklistScientificName;
      
      //   if (!maxObservationMap.has(scientificName) || currentDate > maxObservationMap.get(scientificName).date) {
      //     maxObservationMap.set(scientificName, {
      //       date: currentDate,
      //       samplingEventIdentifier: entry.samplingEventIdentifier,
      //       entry: { ...entry, date: currentDate },
      //     });
      //   }
      // });
      
      // // Second pass: Process entries and populate uniqueMap
      // results.forEach((entry) => {
      //   const currentDate = convertDateString(entry.observationDate);
      //   const key = `${entry.groupIdentifier}-${entry.indiaChecklistScientificName}`;
      
      //   if (
      //     !latestObservationsMap.has(key) ||
      //     (latestObservationsMap.has(key) && currentDate > latestObservationsMap.get(key).date)
      //   ) {
      //     latestObservationsMap.set(key, {
      //       date: currentDate,
      //       entry: { ...entry, date: currentDate },
      //     });
      //   }
      // });
      
      // // Filter the array to keep only entries with the latest observation date and allSpeciesReported equal to 1
      // const filteredData = Array.from(latestObservationsMap.values()).map((obj) => obj.entry);
      
      // filteredData.forEach((result) => {
      //   const birdScientificName = result.indiaChecklistScientificName;
      
      //   // Count the scientific name only if allSpeciesReported is 1
      //   if (result.allSpeciesReported == "1") {
      //     if (scientificNameCounts.hasOwnProperty(birdScientificName)) {
      //       scientificNameCounts[birdScientificName]++;
      //     } else {
      //       scientificNameCounts[birdScientificName] = 1;
      //     }
      //   }
      
      //   // Add the entry to uniqueMap
      //   const key = result.uniqueValue;
      //   if (!uniqueMap.has(key)) {
      //     const latestObservationDate = maxObservationMap.get(birdScientificName).date;
      //     uniqueMap.set(key, { ...result, latestObservationDate });
      //   }
      // });
      
      // // Prepare the output array
      // const uniqueArray = Array.from(uniqueMap.values());
      // const newArray = uniqueArray.map((ele) => {
      //   const bird = ele.indiaChecklistScientificName;
      //   const latestObservationDate = formatDate(maxObservationMap.get(bird).date);
      //   const samplingEventIdentifier = maxObservationMap.get(bird).samplingEventIdentifier;

      
      //   return {
      //     region: ele.endemicRegion,
      //     indiaChecklistScientificName: ele.indiaChecklistScientificName,
      //     indiaChecklistCommonName: ele.indiaChecklistCommonName,
      //     uniqueValue: ele.uniqueValue,
      //     percentage: isNaN(Math.round((scientificNameCounts[bird] / arr.length) * 100))
      //       ? "0%"
      //       : Math.round((scientificNameCounts[bird] / arr.length) * 100) + "%",
      //     samplingEventIdentifier: samplingEventIdentifier,
      //     observationDate: latestObservationDate,
      //   };
      // });
      
    
      // const sortedArray = newArray.sort((a, b) => {
      //   const uniqueValueA = parseInt(a.uniqueValue, 10);
      //   const uniqueValueB = parseInt(b.uniqueValue, 10);

      //   if (uniqueValueA < uniqueValueB) {
      //     return -1;
      //   }
      //   if (uniqueValueA > uniqueValueB) {
      //     return 1;
      //   }
      //   return 0;
      // })
      
      // res.send(sortedArray);
      // NEW: the database counts and returns one row per species (helper/speciesSummary.js)
      const species = await latestSightings(
        { [Op.and]: arr1 },
        { endemicRegion: { [Sequelize.Op.in]: allowedRegions }, [Op.and]: arr1 },
        "endemicRegion"
      );
      const sortedArray = species
        .map((s) => ({
          region: s.endemicRegion,
          indiaChecklistScientificName: s.indiaChecklistScientificName,
          indiaChecklistCommonName: s.indiaChecklistCommonName,
          uniqueValue: s.uniqueValue,
          percentage: s.percentage,
          samplingEventIdentifier: s.samplingEventIdentifier,
          observationDate: s.observationDate,
        }))
        .sort((a, b) => parseInt(a.uniqueValue, 10) - parseInt(b.uniqueValue, 10));
      res.send(sortedArray);
    } catch (error) {
      console.error(error);
      res.status(500).send("An error occurred while processing the data");
    }
  },
  async mostCommonSpecies(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "mostCommonSpecies")) return;
    try {
      const filePath = req.file.buffer;
      // Read the contents of the file
      const fileData = filePath.toString("utf-8");
      const data = JSON.parse(fileData);
      const polygonText = geojsonToWkt(data);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      // OLD: fetched every list and sighting, then counted them here
      // const groupIdentifier = await Kinnaur.findAll({
      //   attributes: [
      //     "allSpeciesReported",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //      // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //      // [
      //      //  Sequelize.literal(`
      //      //    CASE
      //      //      WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //      //      THEN "samplingEventIdentifier"
      //      //      ELSE "groupIdentifier"
      //      //    END
      //      //  `),
      //      //  "groupIdentifier", 
      //      // ],
      //      // NEW: use the column directly
      //      "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   group: [
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // Sequelize.literal(`
      //     //   CASE
      //     //     WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //     THEN "samplingEventIdentifier"
      //     //     ELSE "groupIdentifier"
      //     //   END
      //     // `),
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     "allSpeciesReported"],
      //   raw: true,
      // });
      // const results = await Kinnaur.findAll({
      //   attributes: [
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //     "uniqueValue",
      //     "allSpeciesReported",
      //     "category",
      //     [
      //       Sequelize.fn(
      //         "count",
      //         Sequelize.col("indiaChecklistScientificName")
      //       ),
      //       "count",
      //     ],
      //     // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //     // [
      //     //   Sequelize.literal(`
      //     //     CASE
      //     //       WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //     //       THEN "samplingEventIdentifier"
      //     //       ELSE "groupIdentifier"
      //     //     END
      //     //   `),
      //     //   "groupIdentifier",
      //     // ],
      //     // NEW: use the column directly
      //     "groupIdentifier",
      //     [
      //       Sequelize.fn(
      //         "COUNT",
      //         Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
      //       ),
      //       "uniqueGroupCount",
      //     ],
      //   ],
      //   where: {
      //     category: ["species", "issf", "domestic"],
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   group: [
      //     "indiaChecklistScientificName",
      //     "indiaChecklistCommonName",
      //      // OLD: per-row CASE, merges already stores this value in "groupIdentifier"
      //      // Sequelize.literal(`
      //      //  CASE
      //      //      WHEN "groupIdentifier" IS NULL OR "groupIdentifier" = 'NA' OR "groupIdentifier" = '' 
      //      //      THEN "samplingEventIdentifier"
      //      //      ELSE "groupIdentifier"
      //      //  END
      //      // `),
      //      // NEW: use the column directly
      //      "groupIdentifier",
      //     "uniqueValue",
      //     "allSpeciesReported",
      //     "category",
      //   ],
      //   raw: true,
      // });
      // const scientificNameCounts = {};
      // const arr = [];
      // const uniqueMap = new Map();
      // // OLD: arr.includes() re-read the whole list for every row, very slow for large districts
      // // groupIdentifier.map((result) => {
      // //   if (
      // //     !arr.includes(result.groupIdentifier) &&
      // //     result.allSpeciesReported == "1"
      // //   ) {
      // //     arr.push(result.groupIdentifier);
      // //   }
      // // });
      // // NEW: a Set finds duplicates instantly
      // new Set(
      //   groupIdentifier
      //     .filter((r) => r.allSpeciesReported == "1")
      //     .map((r) => r.groupIdentifier)
      // ).forEach((id) => arr.push(id));
      // results.forEach((result) => {
      //   const birdScientificName = result.indiaChecklistScientificName;
      //   if (
      //     scientificNameCounts.hasOwnProperty(birdScientificName) &&
      //     result.allSpeciesReported == "1"
      //   ) {
      //     scientificNameCounts[birdScientificName]++;
      //   } else if (result.allSpeciesReported == "1") {
      //     scientificNameCounts[birdScientificName] = 1;
      //   }
      //   const key = result.uniqueValue;
      //   if (!uniqueMap.has(key)) {
      //     uniqueMap.set(key, result);
      //   }
      // });
      // const uniqueArray = [...uniqueMap.values()];
      // const newArray = uniqueArray.map((ele) => {
      //   let bird = ele.indiaChecklistScientificName;
      //   return {
      //     indiaChecklistScientificName: ele.indiaChecklistScientificName,
      //     indiaChecklistCommonName: ele.indiaChecklistCommonName,
      //     count: scientificNameCounts[bird],
      //     percentage: isNaN(
      //       Math.round((scientificNameCounts[bird] / arr.length) * 100)
      //     )
      //       ? "0"
      //       : Math.round((scientificNameCounts[bird] / arr.length) * 100),
      //   };
      // });
      // newArray.sort((a, b) => {
      //   const percentageA = parseInt(a.percentage); // Convert percentage to a number
      //   const percentageB = parseInt(b.percentage);
      //   return percentageB - percentageA;
      // });
      // const top10 = newArray.slice(0, 10);
      // res.send(top10);
      // NEW: the database counts and returns one row per species (helper/speciesSummary.js)
      const top10 = await mostCommon(
        { [Op.and]: arr1 },
        { category: ["species", "issf", "domestic"], [Op.and]: arr1 },
        ["category"]
      );
      res.send(top10);
    } catch (err) {
      console.error("Error:", err);
      res.status(500).send("An error occurred while processing the data");
    }
  },
  async seasonalChart(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "seasonalChart")) return;
    try {
      function getMonth(dateStr) {
        const date = new Date(dateStr);
        const month = date.toLocaleString("default", {
          month: "short",
        });
        return month;
      }
      const filePath = req.file.buffer;
      // Read the contents of the file
      const fileData = filePath.toString("utf-8");
      const data = JSON.parse(fileData);
      const polygonText = geojsonToWkt(data);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      // OLD: grouped every list/date row and counted months in Node
      // const groupIdentifier = await Kinnaur.findAll({
      //   attributes: [
      //     "allSpeciesReported",
      //     "observationDate",
      //     "groupIdentifier",
      //   ],
      //   where: { [Op.and]: arr1 },
      //   group: ["groupIdentifier", "allSpeciesReported", "observationDate"],
      //   raw: true,
      // });
      // NEW: one row per month
      const groupIdentifier = await Kinnaur.findAll({
        attributes: [
          "allSpeciesReported",
          [Sequelize.literal('EXTRACT(MONTH FROM "samplingEventDate")'), "month"],
          [
            Sequelize.fn(
              "COUNT",
              Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
            ),
            "uniqueGroupCount",
          ],
        ],
        where: {
          [Op.and]: arr1,
        },
        group: [
          "allSpeciesReported",
          Sequelize.literal('EXTRACT(MONTH FROM "samplingEventDate")'),
        ],
        raw: true,
      });
      // OLD: returned one row per species, list and date, then counted in Node
      // const results1 = await Kinnaur.findAll({ ... group by groupIdentifier, observationDate ...})
      // NEW: one row per migratory species and month
      const results1 = await Kinnaur.findAll({
        attributes: [
          "indiaChecklistScientificName",
          "indiaChecklistCommonName",
          "uniqueValue",
          "migratoryStatusWithinIndia",
          [Sequelize.literal('EXTRACT(MONTH FROM "samplingEventDate")'), "month"],
          [
            Sequelize.literal(
              `COUNT(DISTINCT "groupIdentifier") FILTER (WHERE "allSpeciesReported" = '1')`
            ),
            "count",
          ],
        ],
        where: {
          [Sequelize.Op.and]: arr1,
          category: ["species", "domestic", "issf"],
        },
        group: [
          "indiaChecklistScientificName",
          "indiaChecklistCommonName",
          "uniqueValue",
          "migratoryStatusWithinIndia",
          Sequelize.literal('EXTRACT(MONTH FROM "samplingEventDate")'),
        ],
        raw: true,
      });
      const results = results1.filter((ele) => {
        const pattern = /^(?!.*(Resident|Uncertain)).*$/;
        return pattern.test(ele.migratoryStatusWithinIndia);
      });
      const scientificNameCounts = {};
      results.forEach((result) => {
        const birdScientificName = result.indiaChecklistCommonName;
        const monthCount = Number(result.count) || 0;
        if (!birdScientificName || monthCount === 0) return;
        scientificNameCounts[birdScientificName] =
          (scientificNameCounts[birdScientificName] || 0) + monthCount;
      });
      const scientificNameArray = Object.entries(scientificNameCounts);
      // Sort the array in descending order based on the counts
      scientificNameArray.sort((a, b) => b[1] - a[1]);

      // Get the top 10 bird species
      const top10Birds = scientificNameArray.slice(0, 10);
      // If you want just the names of the top 10 birds
      // const top10BirdNames = top10Birds.map(([scientificName]) => scientificName);
      const months = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];

      const birdData = {};

      // const birdData = {};

      results.forEach((result) => {
        const birdName = result.indiaChecklistCommonName;
        const scientificName = result.indiaChecklistScientificName;
        const resultMonth =
          // OLD: month position in DD-MM-YYYY
          // months[parseInt(result.observationDate.slice(3, 5)) - 1];
          // NEW: month position in YYYY-MM-DD
          // months[parseInt(result.observationDate.slice(5, 7)) - 1];
          months[Number(result.month) - 1];

        if (!birdData[birdName]) {
          birdData[birdName] = {
            indiaChecklistCommonName: birdName,
            indiaChecklistScientificName: scientificName,
            monthlyData: {},
          };
        }

        // OLD: each grouped list/date row added 1
        // if (result.allSpeciesReported === "1") {
        //   birdData[birdName].monthlyData[resultMonth]++
        // }
        birdData[birdName].monthlyData[resultMonth] =
          (birdData[birdName].monthlyData[resultMonth] || 0) + (Number(result.count) || 0);
      });
      const sortedBirdData = {};

      // // Sort birdData by bird name
      const sortedBirdNames = Object.keys(birdData).sort();
      sortedBirdNames.forEach((birdName) => {
        sortedBirdData[birdName] = {};

        // Sort months chronologically
        months.forEach((month) => {
          sortedBirdData[birdName][month] =
            birdData[birdName]["monthlyData"][month] || 0;
        });
      });

      const top10BirdData = {};
      // Get the top 10 bird names from the previous calculation
      const top10BirdNames1 = top10Birds.map(
        ([scientificName]) => scientificName
      );
      // Filter the sortedBirdData for the top 10 bird species
      for (const birdName of top10BirdNames1) {
        top10BirdData[birdName] = sortedBirdData[birdName];
      }

      const monthGroupCountMap = {};
      months.forEach((month) => {
        monthGroupCountMap[month] = 0;
      });

      // Iterate through your data and count occurrences for each month
      groupIdentifier.forEach((item) => {
        // OLD: parsed observationDate text/date for the month
        // const observationDate = new Date(item.observationDate);
        // const month = item.observationDate.slice(5, 7);
        const month = item.month;
        const allSpeciesReported = item.allSpeciesReported;

        // Check if allSpeciesReported is "1" to include it in the count
        if (allSpeciesReported === "1") {
          const monthName = months[parseInt(month, 10) - 1];
          monthGroupCountMap[monthName] += Number(item.uniqueGroupCount) || 0;
        }
      });
      const anyZero = Object.values(monthGroupCountMap).some(
        (value) => value === 0
      );
      if (!anyZero) {
        const birdDataWithPercentage = {};
        const totalMonthlyCounts = {};
        months.forEach((month) => {
          totalMonthlyCounts[month] = 0;
        });
        // Calculate total counts for each bird and each month
        top10BirdNames1.forEach((birdName) => {
          birdDataWithPercentage[birdName] = {
            indiaChecklistScientificName:
              birdData[birdName].indiaChecklistScientificName, // Use result.indiaChecklistScientificName
            indiaChecklistCommonName: birdName,
            monthlyData: [],
          };

          months.forEach((month) => {
            const count = sortedBirdData[birdName][month] || 0;
            birdDataWithPercentage[birdName].monthlyData.push({
              month,
              count,
              percentage: "0%", // Initialize percentage to 0%
            });
            totalMonthlyCounts[month] += count;
          });
        });

        // // Calculate percentages
        top10BirdNames1.forEach((birdName) => {
          birdDataWithPercentage[birdName].monthlyData.forEach((data) => {
            const percentage =
              totalMonthlyCounts[data.month] === 0
                ? "0%"
                : ((data.count / monthGroupCountMap[data.month]) * 100).toFixed(
                    1
                  ) + "%";
            data.percentage = percentage;
          });
        });
        const arr = [];
        for (let i in birdDataWithPercentage) {
          arr.push(birdDataWithPercentage[i]);
        }
        return res.send(arr);
      } else {
        return res.send({ msg: "denominator is zero" });
      }
    } catch (err) {
      console.error("Error:", err);
      res.status(500).send("An error occurred while processing the data");
    }
  },
  async hotspotArea(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "hotspotArea")) return;
    const filePath = req.file.buffer;
    const fileData = filePath.toString("utf-8");
    // Parse the GeoJSON data
    try {
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
     
     
      const occurrences = await Kinnaur.findAll({
        attributes: [
            "localityId",
            [Sequelize.fn("MIN", Sequelize.col("latitude")), "latitude"],
            [Sequelize.fn("MIN", Sequelize.col("longitude")), "longitude"],
            [
                Sequelize.fn(
                    "COUNT",
                    Sequelize.fn("DISTINCT", Sequelize.col("eBirdScientificName"))
                ),
                "count",
            ],
        ],
        where: {
          localityType: "H",
          category: ["species", "issf", "domestic"],
          [Sequelize.Op.and]: arr1,
        },
        group: ["localityId"], 
        order: [[Sequelize.literal("count"), "DESC"]],
        limit: 5,
        raw: true,
    });

    const results = [];
    for (const o of occurrences) {
      const localityData = await Kinnaur.findOne({
        attributes: ["locality"], 
        where: {
          localityId: o.localityId,
        },
        raw: true,
      });

      results.push({
        ...o, 
        locality: localityData?.locality || "Unknown", 
      });
    }

    res.send(results);
    } catch (error) {
      res.send({ error: error });
    }
  },

  async completeListOfSpecies(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "completeListOfSpecies")) return;
    const filePath = req.file.buffer;
    // Read the contents of the file
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      const list = await Kinnaur.findAll({
        attributes: [
          [Sequelize.literal('DISTINCT ON ("indiaChecklistScientificName") "indiaChecklistScientificName"'), 'indiaChecklistScientificName'],
          "migratoryStatusWithinIndia",
          "indiaChecklistCommonName",
          "uniqueValue",
          "endemicRegion",
          "soibConcernStatus",
          "wpaSchedule",
          "iucnCategory",
        ],
        where: {
          indiaChecklistScientificName: {
            [Op.not]: null,
          },
          [Sequelize.Op.and]: arr1,
        },
        order: [
          ["indiaChecklistScientificName", "ASC"],
          ["uniqueValue", "ASC"],
        ],
        raw: true,
      });
      
      list.sort((a, b) => a.uniqueValue - b.uniqueValue);
      res.send(list);
      
    } catch (err) {
      res.send({ error: err });
    }
  },


  async completeListOfSpeciesGi(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "completeListOfSpeciesGi")) return;
    const filePath = req.file.buffer;
    // Read the contents of the file
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      // OLD: DISTINCT without grouping still scanned every complete-list row into Node
      // const list = await Kinnaur.findAll({
      //   attributes: [
      //              [Sequelize.fn('DISTINCT', Sequelize.col('groupIdentifier')), 'groupIdentifier'],
      //              'latitude',
      //              'longitude',
      //              'samplingEventIdentifier' 
      //   ],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //     allSpeciesReported: "1",
      //   },
      //   order: [['latitude', 'ASC']] 
      // });
      // NEW: one row per unique list and location, which the heatmap still needs
      const list = await Kinnaur.findAll({
        attributes: [
                   'groupIdentifier',
                   'latitude',
                   'longitude',
                   'samplingEventIdentifier' 
        ],
        where: {
          [Sequelize.Op.and]: arr1,
          allSpeciesReported: "1",
        },
        group: ['groupIdentifier', 'latitude', 'longitude', 'samplingEventIdentifier'],
        order: [['latitude', 'ASC']] 
      });
      const updatedList = list.map(item => {
        const data = item.dataValues; 
        if (!data.groupIdentifier || data.groupIdentifier === 'NA' || data.groupIdentifier === 'NA' || data.groupIdentifier === '' || data.groupIdentifier === null) { // Check if groupIdentifier is empty or 'NA'
          data.groupIdentifier = data.samplingEventIdentifier; 
        }
        return data; 
      });
    
      res.send(updatedList); 
    } catch (err) {
      res.send({ error: err });
    }
  },
  
  async waterBirdCongregations(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "waterBirdCongregations")) return;
    try {
      const filePath = req.file.buffer;
      const fileData = filePath.toString("utf-8");
      const data = JSON.parse(fileData);
      const polygonText = geojsonToWkt(data);
      const start = req.query.start || false;
      const end = req.query.end || false;

      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);

      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end],
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range

      // OLD: one row per waterbird checklist, then the highest count was chosen in Node
      // const observations = await Kinnaur.findAll({
      //   attributes: [
      //     "indiaChecklistScientificName",
      //     "onePercentEstimates",
      //     "indiaChecklistCommonName",
      //     [
      //       Sequelize.fn(
      //         "MAX",
      //         Sequelize.cast(Sequelize.col("observationCount"), "numeric")
      //       ),
      //       "highestCongregation",
      //     ],
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //   ],
      //   where: {
      //     onePercentEstimates: {
      //       [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }],
      //     },
      //     observationCount: {
      //       [Op.ne]: "X",
      //     },
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   group: [
      //     "indiaChecklistScientificName",
      //     "onePercentEstimates",
      //     "indiaChecklistCommonName",
      //     "uniqueValue",
      //     "samplingEventIdentifier",
      //     "observationDate",
      //   ],
      //   order: [[Sequelize.col("uniqueValue"), "ASC"]],
      //   raw: true,
      // });
      // NEW: one row per waterbird species, with the checklist that held the highest count
      const observations = await Kinnaur.findAll({
        attributes: [
          "indiaChecklistScientificName",
          "onePercentEstimates",
          "indiaChecklistCommonName",
          [
            Sequelize.fn(
              "MAX",
              Sequelize.cast(Sequelize.col("observationCount"), "numeric")
            ),
            "highestCongregation",
          ],
          "uniqueValue",
          [
            Sequelize.literal(
              `(array_agg("samplingEventIdentifier" ORDER BY CAST("observationCount" AS numeric) DESC, "samplingEventIdentifier"))[1]`
            ),
            "samplingEventIdentifier",
          ],
          [
            Sequelize.literal(
              `(array_agg("observationDate" ORDER BY CAST("observationCount" AS numeric) DESC, "samplingEventIdentifier"))[1]`
            ),
            "observationDate",
          ],
        ],
        where: {
          onePercentEstimates: {
            [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: "" }],
          },
          observationCount: {
            [Op.ne]: "X",
          },
          [Sequelize.Op.and]: arr1,
        },
        group: [
          "indiaChecklistScientificName",
          "onePercentEstimates",
          "indiaChecklistCommonName",
          "uniqueValue",
        ],
        order: [[Sequelize.col("uniqueValue"), "ASC"]],
        raw: true,
      });

      const aggregatedData = {};

      observations.forEach((item) => {
        const observationCount = parseInt(item.highestCongregation, 10);
        const onePercentEstimates = parseInt(item.onePercentEstimates, 10);
        if (observationCount > onePercentEstimates) {
          const onePercentBiographicPopulation = Math.round(
            observationCount / onePercentEstimates
          );

          if (
            !aggregatedData[item.indiaChecklistScientificName] ||
            aggregatedData[item.indiaChecklistScientificName]
              .highestCongregation < observationCount
          ) {
            aggregatedData[item.indiaChecklistScientificName] = {
              indiaChecklistCommonName: item.indiaChecklistCommonName,
              indiaChecklistScientificName: item.indiaChecklistScientificName,
              highestCongregation: item.highestCongregation,
              maxObservationCount: onePercentBiographicPopulation,
              onePercentBiographicPopulation: item.onePercentEstimates,
              uniqueValue: item.uniqueValue,
              samplingEventIdentifier: item.samplingEventIdentifier,
              // OLD: the value was already DD-MM-YYYY
              // observationDate: item.observationDate,
              // NEW: keep sending DD-MM-YYYY, so the screens need no change
              // observationDate: item.observationDate?.split("-").reverse().join("-"),
              // Live observationDate is still DD-MM-YYYY text
              observationDate: /^\d{4}-/.test(item.observationDate || "")
                ? item.observationDate.split("-").reverse().join("-")
                : item.observationDate,
            };
          }
        }
      });

      const resultData = Object.values(aggregatedData);

      res.send({ data: resultData, success: true });
    } catch (error) {
      console.error("Error:", error);
      res.status(500).send("An error occurred while processing the data");
    }
  },

  async effortsDetails(req, res) {
    // OLD: this endpoint scanned the uploaded polygon by itself
    // NEW: reuse one shared scan of the uploaded area
    if (await sendUploadedAreaSection(req, res, "effortsDetails")) return;
    const filePath = req.file.buffer;
    // Read the contents of the file
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      // OLD: spatial filter used only ST_Within on geom
      // const arr1 = [
      // Sequelize.where(
      // Sequelize.fn(
      // "ST_Within",
      // // OLD: built the point from longitude/latitude for each row
      // // Sequelize.fn(
      // //   "ST_SetSRID",
      // //   Sequelize.fn(
      // //     "ST_MakePoint",
      // //     Sequelize.col("longitude"),
      // //     Sequelize.col("latitude")
      // //   ),
      // //   4326
      // // ),
      // // NEW: use the stored, indexed geom column
      // Sequelize.col("geom"),
      // Sequelize.fn("ST_GeomFromText", polygonText, 4326)
      // ),
      // true
      // ),
      // ];
      // NEW: bbox + indexed geom prefilter, then the original polygon
      const arr1 = buildAreaFilter(polygonText, start, end);
      // OLD: date filter compared observationDate directly
      // if (start && end) {
      // arr1.push(
      // Sequelize.where(
      // // OLD: converted the text to a date on every row
      // // Sequelize.fn(
      // //   "TO_DATE",
      // //   Sequelize.col("observationDate"),
      // //   "DD-MM-YYYY"
      // // ),
      // // NEW: the column is already a date
      // Sequelize.col("observationDate"),
      // {
      // [Op.between]: [start, end], // Filter by date range
      // }
      // )
      // );
      // }
      // NEW: buildAreaFilter already applies the date range
      const obj = {};
      // OLD: loaded every matching observation into Node just to count rows
      // const data = await Kinnaur.findAll({
      //   attributes: ["eBirdEnglishName"],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   raw: true,
      // });
      // obj.numberOfObservations = data.length;
      // NEW: let the database count
      const [effortRow] = await Kinnaur.findAll({
        attributes: [
          [Sequelize.literal("COUNT(*)"), "observations"],
          [
            Sequelize.fn(
              "COUNT",
              Sequelize.fn("DISTINCT", Sequelize.col("samplingEventIdentifier"))
            ),
            "lists",
          ],
          [
            Sequelize.fn(
              "COUNT",
              Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier"))
            ),
            "uniqueLists",
          ],
          [
            Sequelize.fn(
              "COUNT",
              Sequelize.fn("DISTINCT", Sequelize.col("observerId"))
            ),
            "observers",
          ],
        ],
        where: {
          [Sequelize.Op.and]: arr1,
        },
        raw: true,
      });
      obj.numberOfObservations = Number(effortRow.observations);
      obj.numberOfList = effortRow.lists;
      obj.numberOfUniqueLists = effortRow.uniqueLists;
      obj.totalNumberOfObservers = Number(effortRow.observers);

      // OLD: pulled every distinct list duration into Node
      // const sample = await Kinnaur.findAll({
      //   attributes: [
      //     [
      //       Sequelize.fn("DISTINCT", Sequelize.col("groupIdentifier")),
      //       "uniqueGroupIdentifier",
      //     ],
      //     "durationMinutes",
      //   ],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   raw: true,
      // });
      // const sampleCount = sample.reduce((acc, obj) => {
      //   const durationMinutes = parseInt(obj.durationMinutes);
      //   return isNaN(durationMinutes) ? acc : acc + durationMinutes;
      // }, 0);
      // obj.totalNumberOfHours = Math.floor(sampleCount / 60);
      // OLD: returned one duration row per list, then added them in Node
      // const durationRows = await Kinnaur.findAll({
      //   attributes: [
      //     "groupIdentifier",
      //     [Sequelize.fn("MIN", Sequelize.col("durationMinutes")), "durationMinutes"],
      //   ],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   group: ["groupIdentifier"],
      //   raw: true,
      // });
      // const sampleCount = durationRows.reduce((acc, row) => {
      //   const durationMinutes = parseInt(row.durationMinutes, 10);
      //   return isNaN(durationMinutes) ? acc : acc + durationMinutes;
      // }, 0);
      // obj.totalNumberOfHours = Math.floor(sampleCount / 60);
      const durationInnerSql = db.getQueryInterface().queryGenerator
        .selectQuery(
          Kinnaur.getTableName(),
          {
            attributes: [
              "groupIdentifier",
              [
                Sequelize.literal(`MIN(
                  CASE
                    WHEN "durationMinutes" ~ '^[0-9]+(\\.[0-9]+)?$'
                    THEN "durationMinutes"::numeric
                    ELSE NULL
                  END
                )`),
                "durationMinutes",
              ],
            ],
            where: { [Sequelize.Op.and]: arr1 },
            group: ["groupIdentifier"],
            tableAs: Kinnaur.name,
          },
          Kinnaur
        )
        .replace(/;$/, "");
      const [durationRow] = await db.query(
        `SELECT COALESCE(SUM("durationMinutes"), 0) AS total_minutes FROM (${durationInnerSql}) AS list_durations`,
        { type: Sequelize.QueryTypes.SELECT }
      );
      obj.totalNumberOfHours = Math.floor(Number(durationRow.total_minutes) / 60);

      // OLD: loaded every distinct observer id into Node
      // const group = await Kinnaur.findAll({
      //   attributes: [
      //     [
      //       Sequelize.fn("DISTINCT", Sequelize.col("observerId")),
      //       "uniqueObserverId",
      //     ],
      //   ],
      //   where: {
      //     [Sequelize.Op.and]: arr1,
      //   },
      //   raw: true,
      // });
      // obj.totalNumberOfObservers = group.length;
      return res.send({ data: obj });
    } catch (err) {
      res.send({ error: err });
    }
  },
};

module.exports = UserController;
