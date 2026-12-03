
import mongoose from "mongoose";

// ==========================================
// COVER IMAGE SCHEMA
// ==========================================

const CoverImageSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
      trim: true,
    },

    publicId: {
      type: String,
      required: true,
      trim: true,
    },
  },
  {
    _id: false,
  }
);

// ==========================================
// BOOK SCHEMA
// ==========================================

const BookSchema = new mongoose.Schema(
  {
    // ======================================
    // BASIC BOOK INFORMATION
    // ======================================

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },

    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
    },

    author: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },

    description: {
      type: String,
      required: true,
      trim: true,
    },

    category: {
      type: String,
      required: true,
      enum: ["Fiction", "Nonfiction"],
    },

    // ======================================
    // BOOK COVER
    // ======================================

    coverImage: {
      type: CoverImageSchema,
      required: true,
    },

    // ======================================
    // PRICING
    // ======================================

    // Store prices in pesewas.
    // GH₵ 18.98 = 1898 pesewas.

    price: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: "Price must be a whole number of pesewas.",
      },
    },

    currency: {
      type: String,
      default: "GHS",
      enum: ["GHS"],
    },

    // ======================================
    // ORIGINAL EBOOK INFORMATION
    // ======================================

    format: {
      type: String,
      required: true,
      enum: ["PDF"],
    },

    // Private original file key in Backblaze B2.
    // Never expose this through customer APIs.

    fileKey: {
      type: String,
      required: true,
      trim: true,
    },

    fileName: {
      type: String,
      required: true,
      trim: true,
    },

    fileSize: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "File size must be a whole number.",
      },
    },

    // ======================================
    // PROCESSED READING ASSETS
    // ======================================

    processingStatus: {
      type: String,
      enum: ["pending", "processing", "ready", "failed"],
      default: "pending",
      required: true,
    },

    // Currently active processed asset version.
    // Starts at 0 because no processed version exists yet.

    assetVersion: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: "Asset version must be a whole number.",
      },
      required: true,
    },

    processedAt: {
      type: Date,
      default: null,
    },

    // Safe processing error information for administrators.
    // Do not store credentials, encryption keys or raw secrets here.

    processingError: {
      type: String,
      default: null,
      maxlength: 500,
      select: false,
    },

    // ======================================
    // PREVIEW SETTINGS
    // ======================================

    // Controls whether customers can read a free sample.
    // Admins can still access the full book.

    previewEnabled: {
  type: Boolean,
  default: true,
  required: true,
},

previewPageLimit: {
  type: Number,
  default: null,
  min: 5,
  max: 15,
},

    // EPUB preview chapter limit.
    //
    // null = calculate automatically:
    // 10% of total chapters, minimum 1, maximum 3.
    //
    // A custom value must be between 1 and 3.

    previewChapterLimit: {
      type: Number,
      default: null,
      min: 1,
      max: 3,
      validate: {
        validator: (value) =>
          value == null || Number.isInteger(value),
        message: "Preview chapter limit must be a whole number.",
      },
    },

    // ======================================
    // ADDITIONAL BOOK INFORMATION
    // ======================================

    language: {
      type: String,
      default: "English",
      trim: true,
    },

    pages: {
      type: Number,
      min: 1,
      validate: {
        validator: (value) =>
          value == null || Number.isInteger(value),
        message: "Pages must be a whole number.",
      },
    },

    publisher: {
      type: String,
      trim: true,
      maxlength: 150,
    },

    // Original publication date of the book.

    publishedAt: {
      type: Date,
    },

    isbn: {
      type: String,
      trim: true,
    },

    // ======================================
    // HOMEPAGE DISPLAY
    // ======================================

    isFeatured: {
      type: Boolean,
      default: false,
    },

    // ======================================
    // PUBLICATION STATUS
    // ======================================

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      index: true,
    },

    // Date the book was published on KharisBooks.

    publishedOn: {
      type: Date,
      default: null,
    },

    // ======================================
    // BOOK STATISTICS
    // ======================================

    totalSales: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalViews: {
      type: Number,
      default: 0,
      min: 0,
    },

    averageRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },

    totalReviews: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ======================================
    // ADMIN TRACKING
    // ======================================

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    updatedBy: {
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

// ==========================================
// INDEXES
// ==========================================

// Public book listings.

BookSchema.index({
  status: 1,
  publishedOn: -1,
});

// Filter books by category.

BookSchema.index({
  category: 1,
  status: 1,
  publishedOn: -1,
});

// Featured books on the homepage.

BookSchema.index({
  isFeatured: 1,
  status: 1,
  publishedOn: -1,
});

// Filter and sort books by price.

BookSchema.index({
  status: 1,
  price: 1,
});

// Find books by processing status.

BookSchema.index({
  processingStatus: 1,
  updatedAt: -1,
});

// ==========================================
// MODEL EXPORT
// ==========================================

const Book =
  mongoose.models.Book ||
  mongoose.model("Book", BookSchema);

export default Book;
