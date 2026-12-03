
import "server-only";

import {
  HeadObjectCommand,
} from "@aws-sdk/client-s3";

import s3Client, {
  B2_BUCKET_NAME,
} from "./b2.js";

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

export async function verifyBookUpload({
  fileKey,
  expectedFileSize,
  expectedContentType,
}) {
  // 1. Validate storage key.
  if (
    typeof fileKey !== "string" ||
    !/^books\/[a-f0-9-]+\.(pdf|epub)$/i.test(fileKey)
  ) {
    throw new Error("Invalid ebook storage key.");
  }

  // 2. Determine expected file format.
  const extension = fileKey.split(".").pop().toLowerCase();
  const fileConfig = ALLOWED_FORMATS[extension];

  if (!fileConfig) {
    throw new Error("Unsupported ebook format.");
  }

  // 3. Validate expected size.
  if (
    !Number.isSafeInteger(expectedFileSize) ||
    expectedFileSize <= 0 ||
    expectedFileSize > MAX_BOOK_FILE_SIZE
  ) {
    throw new Error("Invalid ebook file size.");
  }

  // 4. Validate expected content type.
  if (expectedContentType !== fileConfig.contentType) {
    throw new Error("Invalid ebook content type.");
  }

  // 5. Check the actual object in Backblaze.
  const result = await s3Client.send(
    new HeadObjectCommand({
      Bucket: B2_BUCKET_NAME,
      Key: fileKey,
    })
  );

  // 6. Verify actual file size.
  if (result.ContentLength !== expectedFileSize) {
    throw new Error("Uploaded ebook file size does not match.");
  }

  if (
    result.ContentLength <= 0 ||
    result.ContentLength > MAX_BOOK_FILE_SIZE
  ) {
    throw new Error("Uploaded ebook file size is invalid.");
  }

  // 7. Verify actual content type.
  if (result.ContentType !== fileConfig.contentType) {
    throw new Error("Uploaded ebook content type does not match.");
  }

  return {
    verified: true,
    fileKey,
    fileSize: result.ContentLength,
    format: fileConfig.format,
    contentType: result.ContentType,
  };
}
