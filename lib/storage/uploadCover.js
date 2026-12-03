
import "server-only";

import { randomUUID } from "node:crypto";
import cloudinary from "./cloudinary.js";

// ==========================================
// CONFIGURATION
// ==========================================

const MAX_COVER_SIZE = 5 * 1024 * 1024; // 5 MB

// ==========================================
// VALIDATE IMAGE CONTENT
// ==========================================

function detectImageFormat(buffer) {
  // JPEG
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "jpg";
  }

  // PNG
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
  ) {
    return "png";
  }

  // WEBP
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }

  return null;
}

// ==========================================
// UPLOAD COVER IMAGE
// ==========================================

export async function uploadCover({ fileBuffer }) {
  // 1. Validate file
  if (!Buffer.isBuffer(fileBuffer) || fileBuffer.length === 0) {
    throw new Error("A valid cover image is required.");
  }

  // 2. Check file size
  if (fileBuffer.length > MAX_COVER_SIZE) {
    throw new Error("Cover image cannot exceed 5 MB.");
  }

  // 3. Check actual image format
  const imageFormat = detectImageFormat(fileBuffer);

  if (!imageFormat) {
    throw new Error("Only JPEG, PNG and WEBP cover images are allowed.");
  }

  // 4. Generate a unique Cloudinary public ID
  const publicId = `kharisbooks/covers/${randomUUID()}`;

  // 5. Upload image using Cloudinary upload stream
  const result = await new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: "image",
        overwrite: false,
        allowed_formats: ["jpg", "png", "webp"],
      },
      (error, uploadResult) => {
        if (error) {
          return reject(error);
        }

        if (!uploadResult) {
          return reject(new Error("Cloudinary did not return an upload result."));
        }

        resolve(uploadResult);
      }
    );

    uploadStream.end(fileBuffer);
  });

  // 6. Return information for MongoDB
  return {
    url: result.secure_url,
    publicId: result.public_id,
  };
}
