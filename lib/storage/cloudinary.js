
import "server-only";

import { v2 as cloudinary } from "cloudinary";

// ==========================================
// CLOUDINARY CONFIGURATION
// ==========================================

const requiredEnvVariables = [
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
];

// Check that required environment variables exist.
for (const variable of requiredEnvVariables) {
  if (!process.env[variable]) {
    throw new Error(
      `Missing Cloudinary environment variable: ${variable}`
    );
  }
}

// Configure Cloudinary.
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

// ==========================================
// EXPORT
// ==========================================

export default cloudinary;
