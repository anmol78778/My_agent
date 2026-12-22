import mongoose from "mongoose";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const connectDb = async ({ quiet = false, retries = 5 } = {}) => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await mongoose.connect(process.env.MONGODB_URI, {
        family: 4,
        serverSelectionTimeoutMS: 20000,
        connectTimeoutMS: 20000,
        maxPoolSize: 20,
        minPoolSize: 1,
        maxIdleTimeMS: 30000,
      });

      if (!quiet) {
        console.log("MongoDB connected successfully");
        console.log("Database:", mongoose.connection.name);
        console.log("Host:", mongoose.connection.host);
      }

      return mongoose.connection;
    } catch (error) {
      lastError = error;
      console.error(
        `MongoDB connection error (attempt ${attempt}/${retries}):`,
        error.message || error
      );
      if (attempt < retries) {
        const delayMs = Math.min(2000 * attempt, 8000);
        if (!quiet) {
          console.log(`Retrying MongoDB connection in ${delayMs / 1000}s...`);
        }
        await sleep(delayMs);
      }
    }
  }

  if (!quiet) {
    process.exit(1);
  }
  throw lastError;
};

export default connectDb;
