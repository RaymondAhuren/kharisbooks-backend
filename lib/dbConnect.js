
import "server-only";
import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI;


// Prevent the application from starting without a database URI.
if (!MONGODB_URI) {
  throw new Error(
    "MONGODB_URI is missing. Please add it to your .env.local file."
  );
}

// Reuse the connection across Next.js requests and hot reloads.
let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = {
    conn: null,
    promise: null,
  };
}

// Configure Mongoose connection events only once.
if (!global.mongooseListenersConfigured) {
  mongoose.connection.on("disconnected", () => {
    console.warn("[MongoDB] Database connection lost.");
  });

  mongoose.connection.on("error", (error) => {
    console.error("[MongoDB] Connection error:", error.message);
  });

  global.mongooseListenersConfigured = true;
}

const dbConnect = async () => {
  // Reuse an active connection.
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  // Reuse an existing connection attempt.
  if (!cached.promise) {
    const options = {
      bufferCommands: false,
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      autoIndex: process.env.NODE_ENV !== "production",
    };

    console.log("[MongoDB] Connecting to database...");

    cached.promise = mongoose
      .connect(MONGODB_URI, options)
      .then((mongooseInstance) => {
        console.log(
          `[MongoDB] Connected successfully: ${mongooseInstance.connection.name}`
        );

        return mongooseInstance.connection;
      })
      .catch((error) => {
        console.error("[MongoDB] Connection failed:", error.message);

        // Allow the next request to attempt a fresh connection.
        cached.promise = null;
        cached.conn = null;

        throw error;
      });
  }

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (error) {
    cached.promise = null;
    cached.conn = null;

    throw error;
  }
};

export default dbConnect;
