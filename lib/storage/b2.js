
import "server-only";

import { S3Client } from "@aws-sdk/client-s3";

// ==========================================
// BACKBLAZE B2 CONFIGURATION
// ==========================================

const requiredEnvVariables = [
  "B2_ENDPOINT",
  "B2_REGION",
  "B2_BUCKET_NAME",
  "B2_ACCESS_KEY_ID",
  "B2_SECRET_ACCESS_KEY",
];

// Check that all required environment variables exist.
for (const variable of requiredEnvVariables) {
  if (!process.env[variable]) {
    throw new Error(
      `Missing Backblaze environment variable: ${variable}`
    );
  }
}

// ==========================================
// S3 CLIENT
// ==========================================

const s3Client = new S3Client({
  endpoint: process.env.B2_ENDPOINT,
  region: process.env.B2_REGION,

  credentials: {
    accessKeyId: process.env.B2_ACCESS_KEY_ID,
    secretAccessKey: process.env.B2_SECRET_ACCESS_KEY,
  },

  // Required for Backblaze B2 S3-compatible storage.
  forcePathStyle: true,

  // Retry temporary connection failures.
  maxAttempts: 3,
});

// ==========================================
// EXPORTS
// ==========================================

// Reuse this client throughout the application.
// Do not create a new S3Client for every upload.

export const B2_BUCKET_NAME = process.env.B2_BUCKET_NAME;

export default s3Client;
