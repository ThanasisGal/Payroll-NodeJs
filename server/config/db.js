const mongoose = require("mongoose");
const performanceDiagnostics = require('../utils/employmentReviewPerformance');
const { buildMongooseConnectionOptions } = require('./automaticDbSchemaOperations');
mongoose.set("strictQuery", false);

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(
      process.env.MONGODB_URL,
      buildMongooseConnectionOptions(performanceDiagnostics.mongoOptions())
    );
    performanceDiagnostics.attachMongoClient(conn.connection.getClient());
    if (performanceDiagnostics.enabled()) {
      const target = new URL(process.env.MONGODB_URL);
      performanceDiagnostics.emit('dev_database_target', {
        seedHost: target.hostname, database: conn.connection.name,
        replicaSet: conn.connection.getClient().options.replicaSet || null,
        serverHosts: [...(conn.connection.getClient().topology?.description?.servers?.keys() || [])]
      });
    }
    console.log("✅ Database connected");
    // console.log(`Database connected: ${conn.connection.host}`);
  } catch (error) {
    console.log("❌ Database not connected");
    // console.log("Database not connected", error);
  }
};

module.exports = connectDB;
