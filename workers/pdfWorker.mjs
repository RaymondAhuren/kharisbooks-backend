
// workers/pdfWorker.mjs

import os from "node:os";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

import dbConnect from "../lib/dbConnect.js";

import Book from "../models/Book.js";
import BookProcessing from "../models/BookProcessing.js";

import { processPdfFile } from "../lib/books/pdf/processPdfFile.js";

// ======================================================
// WORKER SETTINGS
// ======================================================

const POLL_INTERVAL = 5000;

// A job lock lasts five minutes.
const LOCK_DURATION = 5 * 60 * 1000;

// The worker renews its lock every 30 seconds.
const HEARTBEAT_INTERVAL = 30 * 1000;

// Stop processing if the database cannot confirm ownership
// after three consecutive heartbeat failures.
const MAX_HEARTBEAT_FAILURES = 3;

const WORKER_ID = `${os.hostname()}-${process.pid}-${randomUUID()}`;

let shuttingDown = false;

// ======================================================
// HELPER
// ======================================================

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSafeErrorMessage(error) {
  return String(error?.message || "Unknown processing error.")
    .replace(/\s+/g, " ")
    .slice(0, 500);
}

// ======================================================
// 1. CLAIM A PROCESSING JOB
// ======================================================

async function claimProcessingJob() {
  const now = new Date();

  const lockExpiresAt = new Date(
    now.getTime() + LOCK_DURATION
  );

  const job = await BookProcessing.findOneAndUpdate(
    {
      // Do not claim jobs that have used all their attempts.
      $expr: {
        $lt: ["$attempts", "$maxAttempts"],
      },

      $or: [
        // New jobs waiting in the queue.
        {
          status: "queued",
        },

        // Jobs whose previous worker's lock has expired.
        {
          status: "processing",
          $or: [
            { lockExpiresAt: null },
            { lockExpiresAt: { $lte: now } },
          ],
        },
      ],
    },
    {
      $set: {
        status: "processing",
        workerId: WORKER_ID,
        lockedAt: now,
        lockExpiresAt,
        startedAt: now,
        errorCode: null,
        errorMessage: null,
        failedAt: null,
      },

      $inc: {
        attempts: 1,
      },
    },
    {
      returnDocument: "after",
      sort: {
        createdAt: 1,
      },
    }
  );

  return job;
}

// ======================================================
// 2. RENEW THE JOB LOCK
// ======================================================

async function renewJobLock(job) {
  const now = new Date();

  const newExpiry = new Date(
    now.getTime() + LOCK_DURATION
  );

  const result = await BookProcessing.updateOne(
    {
      _id: job._id,
      status: "processing",
      workerId: WORKER_ID,
      attempts: job.attempts,

      // Never renew a lock that has already expired.
      lockExpiresAt: {
        $gt: now,
      },
    },
    {
      $set: {
        lockExpiresAt: newExpiry,
      },
    }
  );

  return result.matchedCount === 1;
}

// ======================================================
// 3. MARK A JOB AS CANCELLED
// ======================================================

async function cancelProcessingJob(job, reason) {
  const now = new Date();

  const result = await BookProcessing.updateOne(
    {
      _id: job._id,
      status: "processing",
      workerId: WORKER_ID,
      attempts: job.attempts,
      lockExpiresAt: {
        $gt: now,
      },
    },
    {
      $set: {
        status: "cancelled",
        errorCode: "BOOK_SOURCE_CHANGED",
        errorMessage: reason,
        workerId: null,
        lockedAt: null,
        lockExpiresAt: null,
      },
    }
  );

  return result.matchedCount === 1;
}

// ======================================================
// 4. COMPLETE A PROCESSING JOB
// ======================================================

async function completeProcessingJob(job, result) {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const now = new Date();

    // Confirm that this worker still owns the job.
    const updatedJob = await BookProcessing.findOneAndUpdate(
      {
        _id: job._id,

        // Correct model field: status, not processingStatus.
        status: "processing",

        workerId: WORKER_ID,
        attempts: job.attempts,

        // The lock must still be valid.
        lockExpiresAt: {
          $gt: now,
        },
      },
      {
        $set: {
          status: "completed",

          // Store the attempt-specific folder.
          processedPrefix: result.processedPrefix,

          pageCount: result.pageCount,
          assetCount: result.assetCount,

          completedAt: now,

          workerId: null,
          lockedAt: null,
          lockExpiresAt: null,

          errorCode: null,
          errorMessage: null,
        },
      },
      {
        returnDocument: "after",
        session,
      }
    );

    if (!updatedJob) {
      throw new Error(
        "Worker no longer owns this job. Completion was stopped."
      );
    }

    // Only mark the book ready if:
    // 1. It is still using the original file.
    // 2. It is still a PDF.
    // 3. Its processing status is still processing.
    const bookUpdate = await Book.updateOne(
      {
        _id: job.bookId,
        fileKey: job.sourceFileKey,
        format: job.format,
        processingStatus: "processing",
      },
      {
        $set: {
          processingStatus: "ready",
          assetVersion: job.assetVersion,
          processedAt: now,
          processingError: null,
          pages: result.pageCount,
        },
      },
      {
        session,
      }
    );

    if (bookUpdate.matchedCount !== 1) {
      throw new Error(
        "The original book file or processing state has changed. The processing result cannot be completed."
      );
    }

    await session.commitTransaction();

    console.log(
      `Job ${job._id} completed successfully.`
    );
  } catch (error) {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }

    throw error;
  } finally {
    await session.endSession();
  }
}

// ======================================================
// 5. HANDLE A FAILED PROCESSING JOB
// ======================================================

async function failProcessingJob(
  job,
  error,
  { permanent = false } = {}
) {
  const now = new Date();

  const shouldRetry =
    !permanent && job.attempts < job.maxAttempts;

  const newStatus = shouldRetry ? "queued" : "failed";

  const safeMessage = getSafeErrorMessage(error);

  // Update only if this worker still owns an unexpired lock.
  const updatedJob = await BookProcessing.findOneAndUpdate(
    {
      _id: job._id,
      status: "processing",
      workerId: WORKER_ID,
      attempts: job.attempts,
      lockExpiresAt: {
        $gt: now,
      },
    },
    {
      $set: {
        status: newStatus,

        errorCode: permanent
          ? "UNSUPPORTED_PROCESSING_FORMAT"
          : "PROCESSING_ERROR",

        errorMessage: safeMessage,

        failedAt: shouldRetry ? null : now,

        workerId: null,
        lockedAt: null,
        lockExpiresAt: null,
      },
    },
    {
      returnDocument: "after",
    }
  );

  // The lock may have expired or another worker may own the job.
  if (!updatedJob) {
    console.error(
      `Could not update job ${job._id}: this worker no longer owns it.`
    );

    return;
  }

  if (shouldRetry) {
    console.log(
      `Job ${job._id} returned to the queue. Attempt ${job.attempts}/${job.maxAttempts}.`
    );

    return;
  }

  // Only update the book if it still uses the same original file.
  await Book.updateOne(
    {
      _id: job.bookId,
      fileKey: job.sourceFileKey,
      format: job.format,
    },
    {
      $set: {
        processingStatus: "failed",
        processingError: safeMessage,
      },
    }
  );

  console.error(
    `Job ${job._id} permanently failed after ${job.attempts} attempts.`
  );
}

// ======================================================
// 6. CLEAN UP JOBS THAT HAVE EXHAUSTED ALL ATTEMPTS
// ======================================================

async function failExhaustedJobs() {
  const now = new Date();

  // These jobs cannot be claimed again because attempts >= maxAttempts.
  const exhaustedJobs = await BookProcessing.find({
    $expr: {
      $gte: ["$attempts", "$maxAttempts"],
    },

    $or: [
      {
        status: "queued",
      },
      {
        status: "processing",
        $or: [
          { lockExpiresAt: null },
          { lockExpiresAt: { $lte: now } },
        ],
      },
    ],
  })
    .select("_id bookId sourceFileKey format attempts maxAttempts")
    .lean();

  for (const job of exhaustedJobs) {
    const updateResult = await BookProcessing.updateOne(
      {
        _id: job._id,

        $expr: {
          $gte: ["$attempts", "$maxAttempts"],
        },

        $or: [
          {
            status: "queued",
          },
          {
            status: "processing",
            $or: [
              { lockExpiresAt: null },
              { lockExpiresAt: { $lte: now } },
            ],
          },
        ],
      },
      {
        $set: {
          status: "failed",
          errorCode: "MAX_ATTEMPTS_REACHED",
          errorMessage:
            "The processing job exhausted all available attempts.",
          failedAt: now,
          workerId: null,
          lockedAt: null,
          lockExpiresAt: null,
        },
      }
    );

    if (updateResult.modifiedCount !== 1) {
      continue;
    }

    await Book.updateOne(
      {
        _id: job.bookId,
        fileKey: job.sourceFileKey,
        format: job.format,
      },
      {
        $set: {
          processingStatus: "failed",
          processingError:
            "The processing job exhausted all available attempts.",
        },
      }
    );

    console.error(
      `Job ${job._id} marked as failed because it exhausted its attempts.`
    );
  }
}

// ======================================================
// 7. PROCESS ONE JOB
// ======================================================

async function processJob(job) {
  console.log("----------------------------------------");
  console.log(`Processing job: ${job._id}`);
  console.log(`Book ID: ${job.bookId}`);
  console.log(`Format: ${job.format}`);
  console.log(`Attempt: ${job.attempts}/${job.maxAttempts}`);
  console.log("----------------------------------------");

  let heartbeatRunning = false;
  let consecutiveHeartbeatFailures = 0;
  let leaseLost = false;

  // The processor calls this function between processing steps.
  const shouldContinue = () => !leaseLost;

  // ----------------------------------------------------
  // Start heartbeat
  // ----------------------------------------------------

  const heartbeat = setInterval(async () => {
    if (heartbeatRunning || leaseLost) {
      return;
    }

    heartbeatRunning = true;

    try {
      const renewed = await renewJobLock(job);

      if (!renewed) {
        leaseLost = true;

        console.error(
          `Worker lost ownership of job ${job._id}.`
        );

        return;
      }

      // A successful heartbeat resets the failure count.
      consecutiveHeartbeatFailures = 0;
    } catch (error) {
      consecutiveHeartbeatFailures += 1;

      console.error(
        `Heartbeat failed for job ${job._id}:`,
        error.message
      );

      if (
        consecutiveHeartbeatFailures >=
        MAX_HEARTBEAT_FAILURES
      ) {
        leaseLost = true;

        console.error(
          `Worker stopped processing job ${job._id} because it could not confirm lock ownership.`
        );
      }
    } finally {
      heartbeatRunning = false;
    }
  }, HEARTBEAT_INTERVAL);

  // Do not keep the Node process alive only because of this timer.
  heartbeat.unref?.();

  try {
    // --------------------------------------------------
    // Validate format
    // --------------------------------------------------

    if (job.format !== "PDF") {
      const error = new Error(
        `Unsupported processing format: ${job.format}.`
      );

      // EPUB processing has not been implemented yet.
      await failProcessingJob(job, error, {
        permanent: true,
      });

      return;
    }

    // --------------------------------------------------
    // Confirm that the book still has the original file
    // --------------------------------------------------

    const book = await Book.findOne({
      _id: job.bookId,
      fileKey: job.sourceFileKey,
      format: job.format,
    })
      .select("_id fileKey format")
      .lean();

    if (!book) {
      await cancelProcessingJob(
        job,
        "The book's original file or format changed before processing."
      );

      console.log(
        `Job ${job._id} cancelled because its source file changed.`
      );

      return;
    }

    // --------------------------------------------------
    // Mark the book as processing
    // --------------------------------------------------

    const bookUpdate = await Book.updateOne(
      {
        _id: job.bookId,
        fileKey: job.sourceFileKey,
        format: job.format,
      },
      {
        $set: {
          processingStatus: "processing",
          processingError: null,
        },
      }
    );

    if (bookUpdate.matchedCount !== 1) {
      throw new Error(
        "Could not confirm the original book file before processing."
      );
    }

    // --------------------------------------------------
    // Create an attempt-specific folder
    // --------------------------------------------------

    // Base folder:
    // processed/books/BOOK_ID/v1/
    //
    // Attempt folders:
    // processed/books/BOOK_ID/v1/attempt-1/
    // processed/books/BOOK_ID/v1/attempt-2/
    // processed/books/BOOK_ID/v1/attempt-3/

    const attemptPrefix =
      `${job.processedPrefix}attempt-${job.attempts}/`;

    // --------------------------------------------------
    // Process the PDF
    // --------------------------------------------------

    const result = await processPdfFile({
      bookId: job.bookId.toString(),

      assetVersion: job.assetVersion,

      sourceFileKey: job.sourceFileKey,

      processedPrefix: attemptPrefix,

      attempt: job.attempts,

      // The PDF processor checks this before rendering
      // each page and before uploading the manifest.
      shouldContinue,
    });

    // --------------------------------------------------
    // Confirm ownership before completing
    // --------------------------------------------------

    if (leaseLost) {
      throw new Error(
        "Worker lost its job lock during PDF processing."
      );
    }

    await completeProcessingJob(job, result);
  } catch (error) {
    console.error(
      `Processing failed for job ${job._id}:`,
      error.message
    );

    // If ownership was lost, do not modify the job.
    // Another worker may already be processing it.
    if (leaseLost) {
      console.error(
        `Job ${job._id} was not updated because this worker lost ownership.`
      );

      return;
    }

    try {
      await failProcessingJob(job, error);
    } catch (updateError) {
      console.error(
        `Could not update failed job ${job._id}:`,
        updateError.message
      );
    }
  } finally {
    clearInterval(heartbeat);
  }
}

// ======================================================
// 8. START WORKER
// ======================================================

async function startWorker() {
  console.log("========================================");
  console.log("KharisBooks PDF Worker Started");
  console.log(`Worker ID: ${WORKER_ID}`);
  console.log(`Hostname: ${os.hostname()}`);
  console.log("========================================");

  await dbConnect();

  console.log("MongoDB connected.");

  while (!shuttingDown) {
    try {
      // First, clean up exhausted jobs.
      await failExhaustedJobs();

      if (shuttingDown) {
        break;
      }

      // Look for the next available job.
      const job = await claimProcessingJob();

      if (!job) {
        await sleep(POLL_INTERVAL);
        continue;
      }

      await processJob(job);
    } catch (error) {
      console.error(
        "Worker loop error:",
        error.message
      );

      await sleep(POLL_INTERVAL);
    }
  }

  console.log("Worker stopped.");
}

// ======================================================
// 9. GRACEFUL SHUTDOWN
// ======================================================

process.on("SIGINT", () => {
  console.log(
    "SIGINT received. Worker will shut down after its current job."
  );

  shuttingDown = true;
});

process.on("SIGTERM", () => {
  console.log(
    "SIGTERM received. Worker will shut down after its current job."
  );

  shuttingDown = true;
});

// ======================================================
// 10. RUN WORKER
// ======================================================

startWorker()
  .catch((error) => {
    console.error("Worker startup failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch((error) => {
      console.error(
        "MongoDB disconnect error:",
        error.message
      );
    });
  });
