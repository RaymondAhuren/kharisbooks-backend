import "server-only";

import { S3Client } from "@aws-sdk/client-s3";

const requiredEnvVariables = [
  "B2_ENDPOINT",
  "B2_REGION",
  "B2_BUCKET_NAME",
  "B2_WORKER_ACCESS_KEY_ID",
  "B2_WORKER_SECRET_ACCESS_KEY",
];

for (const variable of requiredEnvVariables) {
  if (!process.env[variable]) {
    throw new Error(`Missing Backblaze environment variable: ${variable}`);
  }
}

const s3Client = new S3Client({
  endpoint: process.env.B2_ENDPOINT,
  region: process.env.B2_REGION,

  credentials: {
    accessKeyId: process.env.B2_WORKER_ACCESS_KEY_ID,
    secretAccessKey: process.env.B2_WORKER_SECRET_ACCESS_KEY,
  },

  forcePathStyle: true,
  maxAttempts: 3,
});

export const B2_BUCKET_NAME = process.env.B2_BUCKET_NAME;

export default s3Client;