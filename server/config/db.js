const Sequelize = require("sequelize");
require("dotenv").config();
const db = new Sequelize({
  database: process.env.DB_NAME,
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  host: process.env.DB_HOST,
  port: (process.env.DB_PORT) || 5432, 
  dialect: "postgres",
  dialectOptions: {
    // Cancel a query nobody is waiting for any more; kept just under the
    // browser limit (REPORT_REQUEST_TIMEOUT_MS)
    statement_timeout: 280000,
    ssl: {
      require: true,
      rejectUnauthorized: false, // This setting is required for SSL connections
    },
  },
  pool: {
    max: 20,
    min: 0,
    acquire: 30000,
    idle: 10000, // maximum time (in milliseconds) that a connection can be idle in the pool before being released
  },
});

module.exports = db;