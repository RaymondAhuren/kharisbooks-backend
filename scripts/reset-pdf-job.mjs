import mongoose from "mongoose";
import dbConnect from "../lib/dbConnect.js";
import Book from "../models/Book.js";
import BookProcessing from "../models/BookProcessing.js";

const jobId = "6ae70cce825ac0113c36f655";
const bookId = "6ae6f1b11293743873aacf1d";

async function main() {
  await dbConnect();

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const job = await BookProcessing.findById(jobId).session(session);

      if (!job) {
        throw new Error("Processing job was not found.");
      }

      if (job.bookId.toString() !== bookId) {
        throw new Error("The job does not belong to the expected book.");
      }

      if (job.status !== "failed") {
        throw new Error(`Expected a failed job, but its status is "${job.status}".`);
      }

      const book = await Book.findById(bookId).session(session);

      if (!book) {
        throw new Error("Book was not found.");
      }

      await BookProcessing.updateOne(
        { _id: jobId, status: "failed" },
        {
          $set: {
            status: "queued",
            attempts: 0,
            workerId: null,
            lockedAt: null,
            lockExpiresAt: null,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        },
        { session }
      );

      await Book.updateOne(
        { _id: bookId },
        {
          $set: {
            processingStatus: "pending",
            processingError: null,
          },
        },
        { session }
      );
    });

    console.log("SUCCESS: Processing job reset to queued.");
    console.log("SUCCESS: Book processing status reset to pending.");
    console.log("You can now start the PDF worker.");
  } finally {
    await session.endSession();
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("RESET FAILED:", error.message);
  process.exitCode = 1;
});
