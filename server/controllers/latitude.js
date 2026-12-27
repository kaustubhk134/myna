const { stat } = require("fs");
const Kinnaur = require("../models/birdsData");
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
const reports = require("../helper/reportQueries");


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

// Every report endpoint fails the same way: logged, non-200 (so it is never
// cached as a result) and with a message the client can show.
function sendReportError(res, err) {
  console.error("Report query failed:", err);
  return res.status(500).json({ error: "This report section could not be generated." });
}

// The uploaded area and date range, as the report queries expect them
function readArea(req) {
  const geojson = JSON.parse(req.file.buffer.toString("utf-8"));
  return {
    wkt: geojsonToWkt(geojson),
    start: req.query.start || false,
    end: req.query.end || false,
  };
}

// Distinct species per IUCN category, ignoring names containing digits
const iucnConditions = Object.fromEntries(
  ["Vulnerable", "Critically Endangered", "Near Threatened", "Endangered"].map((category) => [
    category,
    `"iucnCategory" = '${category}' AND "eBirdScientificName" !~ '[0-9]'`,
  ])
);

const UserController = {
  async count1(req, res) {
    try {
      const area = readArea(req);
      const counts = await reports.speciesCounts(area, iucnConditions);
      res.json({ iucnRedListCategoriesCount: counts });
    } catch (error) {
      return sendReportError(res, error);
    }
  },

  async count2(req, res) {
    try {
      const area = readArea(req);
      const n = await reports.speciesCounts(area, {
        cites1: `"citesAppendix" = 'Appendix I'`,
        cites2: `"citesAppendix" = 'Appendix II'`,
        cms1: `"cmsAppendix" = 'Appendix I'`,
        cms2: `"cmsAppendix" = 'Appendix II'`,
        high: `"soibConcernStatus" = 'High'`,
        moderate: `"soibConcernStatus" = 'Moderate'`,
      });
      const pair = (first, one, second, two) => [
        { species: first, count: one },
        { species: second, count: two },
      ];
      res.json({
        soibConservationConcernSpecies: pair("Moderate Priority", n.moderate, "High Priority", n.high),
        citesAppendixSpecies: pair("Appendix I", n.cites1, "Appendix II", n.cites2),
        cmsAppendixSpecies: pair("Appendix I", n.cms1, "Appendix II", n.cms2),
      });
    } catch (error) {
      return sendReportError(res, error);
    }
  },

  async count3(req, res) {
    try {
      const area = readArea(req);
      const species = "category IN ('species', 'issf', 'domestic')";
      const n = await reports.speciesCounts(area, {
        total: species,
        migrate: `${species} AND "migratoryStatusWithinIndia" !~ '(Resident|Uncertain)'`,
        soibHighPriority: `${species} AND "soibConcernStatus" = 'High'`,
        scheduleI: `"wpaSchedule" = 'Schedule-I'`,
        indiaEndemic: `${species} AND "indiaEndemic" = 'Yes'`,
        // Near Threatened is deliberately left out of this headline figure
        iucnRedList: ["Vulnerable", "Critically Endangered", "Endangered"]
          .map((category) => `(${iucnConditions[category]})`)
          .join(" OR "),
      });
      res.json(n);
    } catch (error) {
      return sendReportError(res, error);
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
    try {
      const area = readArea(req);
      const parseYear = (value) => {
        const date = moment(value, ["MM-DD-YYYY", "DD-MM-YYYY"], true);
        return date.isValid() ? date.year() : null;
      };
      const startYear = parseYear(req.query.start || "01-01-1900");
      const endYear = parseYear(req.query.end || getDataEndDate());
      if (startYear === null || endYear === null) {
        return res.status(400).send("Invalid date format. Use DD-MM-YYYY.");
      }
      const totals = await reports.speciesByFirstYear(area);
      res.json(Object.fromEntries(totals.filter(([year]) => year >= startYear && year <= endYear)));
    } catch (error) {
      return sendReportError(res, error);
    }
  },
  
  
  async soibConcernStatus(req, res) {
    try {
      const area = readArea(req);
      const rows = await reports.speciesTable(area, {
        filter: `"soibConcernStatus" = 'High' AND "iucnCategory" IN
          ('Vulnerable', 'Critically Endangered', 'Near Threatened', 'Endangered', 'Least Concern')`,
        region: `CAST(NULL AS text)`,
      });
      // this table has no region column
      res.send(rows.map(({ region, ...row }) => row));
    } catch (error) {
      return sendReportError(res, error);
    }
  },

  async iucnRedListSpeicies(req, res) {
    try {
      const area = readArea(req);
      const order = ["Critically Endangered", "Endangered", "Vulnerable", "Near Threatened"];
      const rows = await reports.speciesTable(area, {
        filter: `"iucnCategory" IN ('Vulnerable', 'Critically Endangered', 'Near Threatened', 'Endangered')`,
        region: `"iucnCategory"`,
      });
      rows.sort((a, b) => order.indexOf(a.region) - order.indexOf(b.region) || a.uniqueValue - b.uniqueValue);
      res.send(rows);
    } catch (error) {
      return sendReportError(res, error);
    }
  },
  async endemincSpecies(req, res) {
    try {
      const area = readArea(req);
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
      const names = allowedRegions.map((name) => `'${name.replace(/'/g, "''")}'`).join(", ");
      res.send(await reports.speciesTable(area, {
        filter: `"endemicRegion" IN (${names})`,
        region: `"endemicRegion"`,
      }));
    } catch (error) {
      return sendReportError(res, error);
    }
  },
  async mostCommonSpecies(req, res) {
    try {
      const area = readArea(req);
      res.send(await reports.mostCommonSpecies(area));
    } catch (error) {
      return sendReportError(res, error);
    }
  },
  async seasonalChart(req, res) {
    try {
      const area = readArea(req);
      res.send(await reports.seasonalChart(area));
    } catch (error) {
      return sendReportError(res, error);
    }
  },
  async hotspotArea(req, res) {
    const filePath = req.file.buffer;
    const fileData = filePath.toString("utf-8");
    // Parse the GeoJSON data
    try {
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      const arr1 = [
        Sequelize.where(
          Sequelize.fn(
            "ST_Within",
            Sequelize.fn(
              "ST_SetSRID",
              Sequelize.fn(
                "ST_MakePoint",
                Sequelize.col("longitude"),
                Sequelize.col("latitude")
              ),
              4326
            ),
            Sequelize.fn("ST_GeomFromText", polygonText, 4326)
          ),
          true
        ),
      ];
      if (start && end) {
        arr1.push(
          Sequelize.where(
            Sequelize.fn(
              "TO_DATE",
              Sequelize.col("observationDate"),
              "DD-MM-YYYY"
            ),
            {
              [Op.between]: [start, end], // Filter by date range
            }
          )
        );
      }
     
     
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
      return sendReportError(res, error);
    }
  },

  async completeListOfSpecies(req, res) {
    const filePath = req.file.buffer;
    // Read the contents of the file
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      const arr1 = [
        Sequelize.where(
          Sequelize.fn(
            "ST_Within",
            Sequelize.fn(
              "ST_SetSRID",
              Sequelize.fn(
                "ST_MakePoint",
                Sequelize.col("longitude"),
                Sequelize.col("latitude")
              ),
              4326
            ),
            Sequelize.fn("ST_GeomFromText", polygonText, 4326)
          ),
          true
        ),
      ];
      if (start && end) {
        arr1.push(
          Sequelize.where(
            Sequelize.fn(
              "TO_DATE",
              Sequelize.col("observationDate"),
              "DD-MM-YYYY"
            ),
            {
              [Op.between]: [start, end], // Filter by date range
            }
          )
        );
      }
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
      return sendReportError(res, err);
    }
  },


  async completeListOfSpeciesGi(req, res) {
    const filePath = req.file.buffer;
    // Read the contents of the file
    try {
      const fileData = filePath.toString("utf-8");
      // Parse the GeoJSON data
      const geojson = JSON.parse(fileData);
      const polygonText = geojsonToWkt(geojson);
      const start = req.query.start || false;
      const end = req.query.end || false;
      const arr1 = [
        Sequelize.where(
          Sequelize.fn(
            "ST_Within",
            Sequelize.fn(
              "ST_SetSRID",
              Sequelize.fn(
                "ST_MakePoint",
                Sequelize.col("longitude"),
                Sequelize.col("latitude")
              ),
              4326
            ),
            Sequelize.fn("ST_GeomFromText", polygonText, 4326)
          ),
          true
        ),
      ];
      if (start && end) {
        arr1.push(
          Sequelize.where(
            Sequelize.fn(
              "TO_DATE",
              Sequelize.col("observationDate"),
              "DD-MM-YYYY"
            ),
            {
              [Op.between]: [start, end], // Filter by date range
            }
          )
        );
      }
      const list = await Kinnaur.findAll({
        attributes: [
                   [Sequelize.fn('DISTINCT', Sequelize.col('groupIdentifier')), 'groupIdentifier'],
                   'latitude',
                   'longitude',
                   'samplingEventIdentifier' 
        ],
        where: {
          [Sequelize.Op.and]: arr1,
          allSpeciesReported: "1",
        },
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
      return sendReportError(res, err);
    }
  },
  
  async waterBirdCongregations(req, res) {
    try {
      const filePath = req.file.buffer;
      const fileData = filePath.toString("utf-8");
      const data = JSON.parse(fileData);
      const polygonText = geojsonToWkt(data);
      const start = req.query.start || false;
      const end = req.query.end || false;

      const arr1 = [
        Sequelize.where(
          Sequelize.fn(
            "ST_Within",
            Sequelize.fn(
              "ST_SetSRID",
              Sequelize.fn(
                "ST_MakePoint",
                Sequelize.col("longitude"),
                Sequelize.col("latitude")
              ),
              4326
            ),
            Sequelize.fn("ST_GeomFromText", polygonText, 4326)
          ),
          true
        ),
      ];

      if (start && end) {
        arr1.push(
          Sequelize.where(
            Sequelize.fn(
              "TO_DATE",
              Sequelize.col("observationDate"),
              "DD-MM-YYYY"
            ),
            {
              [Op.between]: [start, end],
            }
          )
        );
      }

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
          "samplingEventIdentifier",
          "observationDate",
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
          "samplingEventIdentifier",
          "observationDate",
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
              observationDate: item.observationDate,
            };
          }
        }
      });

      const resultData = Object.values(aggregatedData);

      res.send({ data: resultData, success: true });
    } catch (error) {
      console.error("Error:", error);
      return sendReportError(res, error);
    }
  },

  async effortsDetails(req, res) {
    try {
      const area = readArea(req);
      res.send({ data: await reports.effortDetails(area) });
    } catch (error) {
      return sendReportError(res, error);
    }
  },
};

module.exports = UserController;
