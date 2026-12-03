
import "server-only";

import mongoose from "mongoose";
import { HeadObjectCommand } from "@aws-sdk/client-s3";

import Book from "@/models/Book";
import BookProcessing from "@/models/BookProcessing";

import s3Client, {
  B2_BUCKET_NAME,
} from "@/lib/storage/b2";

// Create errors that API routes can handle.
function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Validate the original private B2 file key.
function isValidFileKey(fileKey) {
  return (
    typeof fileKey === "string" &&
    /^books\/[a-zA-Z0-9-]+\.pdf$/i.test(fileKey)
  );
}

/**
 * Creates a processing job for a book.
 *
 * Options:
 * - bookId: ID of the book.
 * - adminId: ID of the admin requesting processing.
 * - session: Optional MongoDB transaction session.
 * - verifyStorage: Whether to verify the original file in B2.
 */
export async function createProcessingJob({
  bookId,
  adminId,
  session = null,
  verifyStorage = true,
}) {
  // 1. Validate IDs.
  if (
    !mongoose.isValidObjectId(bookId) ||
    !mongoose.isValidObjectId(adminId)
  ) {
    throw createError("Invalid book or admin ID.", 400);
  }

  // 2. Find the book.
  let bookQuery = Book.findById(bookId);

  if (session) {
    bookQuery = bookQuery.session(session);
  }

  const book = await bookQuery;

  if (!book) {
    throw createError("Book not found.", 404);
  }

  // 3. Only PDF processing is supported currently.
  if (book.format !== "PDF") {
    throw createError(
      "EPUB processing is not available yet.",
      400
    );
  }

  // 4. Validate the original file key.
  const fileKey = book.fileKey;

  if (!isValidFileKey(fileKey)) {
    throw createError(
      "The book has an invalid original file key.",
      400
    );
  }

  // 5. Confirm the original file exists in private B2 storage.
  if (verifyStorage) {
    let file;

    try {
      file = await s3Client.send(
        new HeadObjectCommand({
          Bucket: B2_BUCKET_NAME,
          Key: fileKey,
        })
      );
    } catch (error) {
      if (
        error.name === "NotFound" ||
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        throw createError(
          "The original ebook file was not found in storage.",
          409
        );
      }

      console.error("B2 file verification error:", error);

      throw createError(
        "Could not verify the original ebook file. Please try again.",
        503
      );
    }

    // 6. Check the stored file size.
    if (file.ContentLength !== book.fileSize) {
      throw createError(
        "The stored ebook file size does not match the book record.",
        409
      );
    }
  }

  // 7. Check for an existing active processing job.
  let activeQuery = BookProcessing.findOne({
    bookId: book._id,
    status: {
      $in: ["queued", "processing"],
    },
  }).sort({ createdAt: -1 });

  if (session) {
    activeQuery = activeQuery.session(session);
  }

  const activeJob = await activeQuery;

  if (activeJob) {
    if (activeJob.sourceFileKey === fileKey) {
      return {
        job: activeJob,
        alreadyExists: true,
      };
    }

    throw createError(
      "Another processing job is already active for this book.",
      409
    );
  }

  // 8. Find the latest assigned asset version.
  let latestQuery = BookProcessing.findOne({
    bookId: book._id,
  }).sort({ assetVersion: -1 });

  if (session) {
    latestQuery = latestQuery.session(session);
  }

  const latestJob = await latestQuery;

  // 9. Calculate the next asset version.
  const currentVersion = Math.max(
    book.assetVersion || 0,
    latestJob?.assetVersion || 0
  );

  const nextVersion = currentVersion + 1;

  // 10. Create the private processed-assets folder.
  const processedPrefix =
    `processed/books/${book._id}/v${nextVersion}/`;

  // 11. Prepare the job.
  const jobData = {
    bookId: book._id,
    assetVersion: nextVersion,
    sourceFileKey: fileKey,
    format: book.format,
    status: "queued",
    processedPrefix,
    attempts: 0,
    maxAttempts: 3,
    createdBy: adminId,
  };

  // 12. Create the job.
  try {
    let job;

    if (session) {
      // Create inside the existing transaction.
      [job] = await BookProcessing.create(
        [jobData],
        { session }
      );
    } else {
      // Normal creation outside a transaction.
      job = await BookProcessing.create(jobData);
    }

    return {
      job,
      alreadyExists: false,
    };
  } catch (error) {
    if (error.code === 11000) {
      // A transaction that receives a duplicate-key error
      // must be allowed to abort. Do not query inside it.
      if (session) {
        throw createError(
          "A processing job already exists for this book version. Please retry.",
          409
        );
      }

      // Outside a transaction, check whether another request
      // successfully created the same active job.
      const existingJob = await BookProcessing.findOne({
        bookId: book._id,
        assetVersion: nextVersion,
      });

      if (
        existingJob &&
        existingJob.sourceFileKey === fileKey &&
        ["queued", "processing"].includes(existingJob.status)
      ) {
        return {
          job: existingJob,
          alreadyExists: true,
        };
      }

      throw createError(
        "A processing job already exists for this book version. Please retry.",
        409
      );
    }

    throw error;
  }
}
