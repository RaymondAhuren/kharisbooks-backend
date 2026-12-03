
import mongoose from "mongoose";

const BookProcessingSchema = new mongoose.Schema(
  {
    // The book this processing job belongs to.
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Book",
      required: true,
      index: true,
    },

    // The version this job is creating.
    // First processing = 1, next replacement = 2, and so on.
    assetVersion: {
      type: Number,
      required: true,
      min: 1,
    },

    // Snapshot of the original file being processed.
    // This ensures the worker processes the correct file,
    // even if the book's original file is later replaced.
    sourceFileKey: {
      type: String,
      required: true,
      trim: true,
    },

    format: {
      type: String,
      enum: ["PDF", "EPUB"],
      required: true,
    },

    // Current state of this processing job.
    status: {
      type: String,
      enum: [
        "queued",
        "processing",
        "completed",
        "failed",
        "cancelled",
      ],
      default: "queued",
      required: true,
    },

    // Private B2 folder where processed assets will be stored.
    // Example: processed/books/BOOK_ID/v1/
    processedPrefix: {
      type: String,
      default: null,
      trim: true,
    },

    // Processing statistics.
    pageCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    chapterCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    assetCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Retry information.
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },

    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
    },

    // Worker information.
    workerId: {
      type: String,
      default: null,
    },

    lockedAt: {
      type: Date,
      default: null,
    },

    lockExpiresAt: {
      type: Date,
      default: null,
    },

    // Processing timestamps.
    startedAt: {
      type: Date,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    failedAt: {
      type: Date,
      default: null,
    },

    // Safe error information for troubleshooting.
    errorCode: {
      type: String,
      default: null,
      maxlength: 100,
    },

    errorMessage: {
      type: String,
      default: null,
      maxlength: 500,
      select: false,
    },

    // Admin who requested the processing job.
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Only one processing job per book version.
BookProcessingSchema.index(
  { bookId: 1, assetVersion: 1 },
  { unique: true }
);

// Helps the worker find queued jobs.
BookProcessingSchema.index({
  status: 1,
  createdAt: 1,
});

// Helps identify expired worker locks.
BookProcessingSchema.index({
  status: 1,
  lockExpiresAt: 1,
});

const BookProcessing =
  mongoose.models.BookProcessing ||
  mongoose.model("BookProcessing", BookProcessingSchema);

export default BookProcessing;
