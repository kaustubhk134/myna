const express = require("express");
const bodyParser = require("body-parser");
const UserController = require("../controllers/latitude");
const multer = require("multer");
const uploadToS3 = require("../upload");
const cacheMiddleware = require("../middlewares/cacheMiddleware");
const { MobileAnalytics } = require("aws-sdk");
const { enqueueReportQuery } = require("../helper/areaFilter");

const router = express.Router();
router.use(bodyParser.json());
const upload = multer();

// OLD: every report section queried the large area at the same time
// NEW: run uploaded-area report queries one after another so a large KML
// cannot start many full spatial scans together. No database objects change.
router.use((req, res, next) => {
  enqueueReportQuery(
    () =>
      new Promise((resolve) => {
        // OLD: a timed-out browser closed the socket and started the next scan
        // while the previous large-area query was still running.
        // res.on("finish", resolve);
        // res.on("close", resolve);
        const done = () => resolve();
        res.on("finish", done);
        res.on("close", () => {
          if (res.writableEnded) done();
        });
        next();
      })
  );
});

const cacheKeyGenerator = (req) => {
  const { start, end } = req.query;
  const pathname = req.originalUrl; 
  const fileBuffer = req.file.buffer;
  const parsedContent = JSON.parse(fileBuffer.toString());
  const state = parsedContent.features[0].properties.stname;
  const county = parsedContent.features[0].properties.dtname;

  if(state && county){
    return `${state}:${county}:${pathname}:${start}:${end}`;
  }else if (parsedContent &&  start && end){
    return `cache_key_for_${encodeURIComponent(req.url)}_${encodeURIComponent(parsedContent.features[0].geometry.coordinates[0])}`
  }else{
    return
  }
};


router.post(
  "/percentage_iucn_redList_species",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.iucnRedListSpeicies
);
router.post(
  "/percentage_endemic_species",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.endemincSpecies
);
router.post(
  "/pertcentage_most_common_species",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.mostCommonSpecies
);
router.post(
  "/seasonal_chart_for_species",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.seasonalChart
);
router.post("/hotspot_area", upload.single("file"), 
cacheMiddleware(cacheKeyGenerator),
 UserController.hotspotArea);


router.post(
  "/complete_List_Of_Species",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.completeListOfSpecies
);

router.post(
  "/complete_List_Of_Species_Gi",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.completeListOfSpeciesGi
);

router.post(
  "/water_bird_congregation",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.waterBirdCongregations
);
router.post(
  "/effortsDetails",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.effortsDetails
);

router.post(
  "/soibConcernStatus",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.soibConcernStatus
);

router.post(
  "/count_iucn_species",
  upload.single("file"),
  cacheMiddleware(cacheKeyGenerator),
  uploadToS3,
  UserController.count1);


  router.post("/count_appendix_species",
    upload.single("file"),
    cacheMiddleware(cacheKeyGenerator),
    uploadToS3,
  UserController.count2);

  router.post("/count_number_species",
    upload.single("file"),
    cacheMiddleware(cacheKeyGenerator),
    uploadToS3,
  UserController.count3);

  router.post("/all_years_count",
    upload.single("file"),
    // cacheMiddleware(cacheKeyGenerator),
    uploadToS3,
  UserController.graph);

module.exports = router;
