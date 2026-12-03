
import "server-only";

import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";

import s3Client, { B2_BUCKET_NAME } from "./b2.js";

// ==========================================
// CONFIGURATION
// ==========================================

// Maximum allowed ebook size: 100 MB.
// We can adjust this limit later.
const MAX_BOOK_FILE_SIZE = 100 * 1024 * 1024;

const ALLOWED_FORMATS = {
  pdf: {
    format: "PDF",
    contentType: "application/pdf",
  },
  epub: {
    format: "EPUB",
    contentType: "application/epub+zip",
  },
};

// ==========================================
// HELPER: CLEAN FILE NAME
// ==========================================

function cleanFileName(fileName) {
  return fileName
    .split(/[\\/]/)
    .pop()
    .replace(/[^\w.\- ()]/g, "_")
    .trim();
}

// ==========================================
// HELPER: VALIDATE FILE CONTENT
// ==========================================

function validateFileContent(buffer, extension) {
  if (extension === "pdf") {
    // PDF files should begin with %PDF-
    const signature = buffer.subarray(0, 5).toString();

    if (signature !== "%PDF-") {
      throw new Error("The uploaded file is not a valid PDF file.");
    }
  }

  if (extension === "epub") {
    // EPUB files are ZIP-based archives.
    const signature = buffer.subarray(0, 4);

    const isZip =
      signature.toString("hex") === "504b0304" ||
      signature.toString("hex") === "504b0506" ||
      signature.toString("hex") === "504b0708";

    if (!isZip) {
      throw new Error("The uploaded file is not a valid EPUB archive.");
    }
  }
}

// ==========================================
// MAIN UPLOAD FUNCTION
// ==========================================

export async function uploadBook({
  fileBuffer,
  originalName,
}) {
  // ----------------------------------------
  // 1. Validate input
  // ----------------------------------------

  if (!Buffer.isBuffer(fileBuffer) || fileBuffer.length === 0) {
    throw new Error("A valid ebook file is required.");
  }

  if (fileBuffer.length > MAX_BOOK_FILE_SIZE) {
    throw new Error("The ebook file cannot exceed 100 MB.");
  }

  if (typeof originalName !== "string" || !originalName.trim()) {
    throw new Error("The original file name is required.");
  }

  // ----------------------------------------
  // 2. Get file extension
  // ----------------------------------------

  const fileName = cleanFileName(originalName);

  const extension = fileName.split(".").pop()?.toLowerCase();

  const fileConfig = ALLOWED_FORMATS[extension];

  if (!fileConfig) {
    throw new Error("Only PDF and EPUB files are allowed.");
  }

  // ----------------------------------------
  // 3. Validate actual file content
  // ----------------------------------------

  validateFileContent(fileBuffer, extension);

  // ----------------------------------------
  // 4. Generate a private storage key
  // ----------------------------------------

  // Never use the original file name as the storage key.
  // This creates a unique, unpredictable object key.

  const uniqueId = randomUUID();

  const fileKey = `books/${uniqueId}.${extension}`;

  // ----------------------------------------
  // 5. Upload to private Backblaze B2
  // ----------------------------------------

  const command = new PutObjectCommand({
    Bucket: B2_BUCKET_NAME,
    Key: fileKey,
    Body: fileBuffer,
    ContentLength: fileBuffer.length,
    ContentType: fileConfig.contentType,

    Metadata: {
      format: fileConfig.format.toLowerCase(),
    },
  });

  await s3Client.send(command);

  // ----------------------------------------
  // 6. Return storage information
  // ----------------------------------------

  return {
    fileKey,
    fileName,
    fileSize: fileBuffer.length,
    format: fileConfig.format,
    contentType: fileConfig.contentType,
  };
}
