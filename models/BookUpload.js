
import mongoose from "mongoose";

const bookUploadSchema = new mongoose.Schema(
  {
    // Admin who requested the upload URL.
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Unique private Backblaze storage key.
    fileKey: {
      type: String,
      required: true,
      unique: true,
    },

    // Original filename supplied by the admin.
    fileName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },

    // Expected file size in bytes.
    fileSize: {
      type: Number,
      required: true,
      min: 1,
      max: 100 * 1024 * 1024,
    },

    // PDF or EPUB.
    format: {
      type: String,
      required: true,
      enum: ["PDF", "EPUB"],
    },

    // Expected MIME type.
    contentType: {
      type: String,
      required: true,
      enum: [
        "application/pdf",
        "application/epub+zip",
      ],
    },

    // Upload lifecycle.
    status: {
      type: String,
      enum: [
        "pending",
        "verified",
        "used",
        "failed",
      ],
      default: "pending",
      required: true,
    },

    // When the upload was verified.
    verifiedAt: {
      type: Date,
      default: null,
    },

    // When the upload was attached to a book.
    usedAt: {
      type: Date,
      default: null,
    },

    // Automatically remove expired upload records.
    expiresAt: {
      type: Date,
      required: true,
      index: {
        expires: 0,
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Find an admin's recent uploads.
bookUploadSchema.index({
  adminId: 1,
  createdAt: -1,
});

const BookUpload =
  mongoose.models.BookUpload ||
  mongoose.model("BookUpload", bookUploadSchema);

export default BookUpload;
