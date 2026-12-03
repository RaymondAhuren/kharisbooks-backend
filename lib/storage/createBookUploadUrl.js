
import "server-only";

import { randomUUID } from "node:crypto";

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import s3Client, { B2_BUCKET_NAME } from "./b2.js";

// Maximum ebook size: 100 MB.
const MAX_BOOK_FILE_SIZE = 100 * 1024 * 1024;

// Only PDF and EPUB files are accepted.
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

// Generate a temporary upload URL.
export async function createBookUploadUrl({
  fileName,
  fileSize,
  contentType,
}) {
  // Validate filename.
  if (
    typeof fileName !== "string" ||
    !fileName.trim() ||
    fileName.length > 255
  ) {
    throw new Error("Invalid ebook file name.");
  }

  // Get file extension.
  const extension = fileName
    .split(".")
    .pop()
    .toLowerCase();

  const fileConfig = ALLOWED_FORMATS[extension];

  if (!fileConfig) {
    throw new Error("Only PDF and EPUB files are allowed.");
  }

  // Validate content type.
  if (contentType !== fileConfig.contentType) {
    throw new Error("Invalid ebook file type.");
  }

  // Validate file size.
  if (
    !Number.isSafeInteger(fileSize) ||
    fileSize <= 0 ||
    fileSize > MAX_BOOK_FILE_SIZE
  ) {
    throw new Error("Ebook file must be between 1 byte and 100 MB.");
  }

  // Generate a unique storage key.
  // The original filename is never used as the storage key.
  const fileKey = `books/${randomUUID()}.${extension}`;

  // Create the upload command.
  const command = new PutObjectCommand({
    Bucket: B2_BUCKET_NAME,
    Key: fileKey,
    ContentType: fileConfig.contentType,
  });

  // Generate a temporary URL valid for 5 minutes.
  const uploadUrl = await getSignedUrl(
    s3Client,
    command,
    {
      expiresIn: 300,
    }
  );

  return {
    uploadUrl,
    fileKey,
    fileName: fileName.trim(),
    fileSize,
    format: fileConfig.format,
    contentType: fileConfig.contentType,
    expiresIn: 300,
  };
}
