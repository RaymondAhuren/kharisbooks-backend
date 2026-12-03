
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import { requireAdmin } from "@/lib/auth/requireAdmin";

import Book from "@/models/Book";
import BookUpload from "@/models/BookUpload";
import BookProcessing from "@/models/BookProcessing";
import Order from "@/models/Order";

import { uploadCover } from "@/lib/storage/uploadCover";
import { verifyBookUpload } from "@/lib/storage/verifyBookUpload";

import {
  deleteBookCover,
  deleteBookFile,
  deleteProcessedBookAssets,
} from "@/lib/storage/deleteBook";

export const runtime = "nodejs";

const MAX_COVER_SIZE = 4 * 1024 * 1024;

// ==========================================
// RESPONSE HELPERS
// ==========================================

function errorResponse(message, status = 500) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}

function createApiError(message, statusCode = 500) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// ==========================================
// REQUEST ORIGIN VALIDATION
// ==========================================

function validateOrigin(request) {
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;

  return !origin || origin === requestOrigin;
}

// ==========================================
// VALIDATION
// ==========================================

const editBookSchema = z.object({
  uploadId: z.preprocess(
    (value) => value == null || value === "" ? undefined : value,
    z.string().regex(/^[a-f\d]{24}$/i, "Invalid upload ID.").optional()
  ),

  title: z.preprocess(
    (value) => value == null ? undefined : value,
    z.string().trim().min(1).max(200).optional()
  ),

  author: z.preprocess(
    (value) => value == null ? undefined : value,
    z.string().trim().min(1).max(150).optional()
  ),

  description: z.preprocess(
    (value) => value == null ? undefined : value,
    z.string().trim().min(1).max(20000).optional()
  ),

  category: z.preprocess(
    (value) => value == null ? undefined : value,
    z.enum(["Fiction", "Nonfiction"]).optional()
  ),

  price: z.preprocess(
    (value) => value == null || value === "" ? undefined : value,
    z.coerce.number().int().min(0).safe().optional()
  ),

  language: z.preprocess(
    (value) => value == null ? undefined : value,
    z.string().trim().min(1).max(80).optional()
  ),

  pages: z.preprocess(
    (value) => value == null || value === "" ? undefined : value,
    z.coerce.number().int().positive().optional()
  ),

  publisher: z.preprocess(
    (value) => value == null ? undefined : value,
    z.string().trim().max(150).optional()
  ),

  publishedAt: z.preprocess(
    (value) => value == null || value === "" ? undefined : value,
    z.coerce.date().optional()
  ),

  isbn: z.preprocess(
    (value) => value == null ? undefined : value,
    z.string().trim().max(30).optional()
  ),

  isFeatured: z.preprocess(
    (value) => value == null || value === "" ? undefined : value,
    z.enum(["true", "false"])
      .transform((value) => value === "true")
      .optional()
  ),
});

// ==========================================
// SLUG HELPER
// ==========================================

function createSlug(title) {
  const baseSlug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 150);

  return `${baseSlug}-${randomUUID().slice(0, 8)}`;
}

// ==========================================
// COVER VALIDATION
// ==========================================

function validateCoverFile(coverFile) {
  if (
    coverFile !== null &&
    (
      typeof coverFile === "string" ||
      typeof coverFile.arrayBuffer !== "function"
    )
  ) {
    throw createApiError("Invalid cover image.", 400);
  }

  if (!coverFile) return;

  if (coverFile.size === 0) {
    throw createApiError("The cover image is empty.", 400);
  }

  if (coverFile.size > MAX_COVER_SIZE) {
    throw createApiError("Cover image cannot exceed 4 MB.", 400);
  }

  if (
    !["image/jpeg", "image/png", "image/webp"].includes(coverFile.type)
  ) {
    throw createApiError(
      "Only JPEG, PNG and WEBP cover images are allowed.",
      400
    );
  }
}

// ==========================================
// PATCH: EDIT BOOK
// ==========================================

export async function PATCH(request, context) {
  let newCover = null;
  let session = null;
  let transactionCommitted = false;

  try {
    // 1. Authenticate admin.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Validate request origin.
    if (!validateOrigin(request)) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Validate book ID.
    const { id } = await context.params;

    if (!mongoose.isValidObjectId(id)) {
      return errorResponse("Invalid book ID.", 400);
    }

    // 4. Read form data.
    let formData;

    try {
      formData = await request.formData();
    } catch {
      return errorResponse("Invalid form data.", 400);
    }

    // 5. Validate cover.
    const coverFile = formData.get("cover");

    validateCoverFile(coverFile);

    // 6. Validate book details.
    const validation = editBookSchema.safeParse({
      uploadId: formData.get("uploadId"),
      title: formData.get("title"),
      author: formData.get("author"),
      description: formData.get("description"),
      category: formData.get("category"),
      price: formData.get("price"),
      language: formData.get("language"),
      pages: formData.get("pages"),
      publisher: formData.get("publisher"),
      publishedAt: formData.get("publishedAt"),
      isbn: formData.get("isbn"),
      isFeatured: formData.get("isFeatured"),
    });

    if (!validation.success) {
      return errorResponse(
        validation.error.issues[0]?.message || "Invalid book details.",
        400
      );
    }

    const data = validation.data;

    // 7. Connect to database.
    await dbConnect();

    // 8. Find existing book.
    const existingBook = await Book.findById(id);

    if (!existingBook) {
      return errorResponse("Book not found.", 404);
    }

    // 9. Prepare editable fields.
    const updateData = {};

    const editableFields = [
      "title",
      "author",
      "description",
      "category",
      "price",
      "language",
      "pages",
      "publisher",
      "publishedAt",
      "isbn",
      "isFeatured",
    ];

    for (const field of editableFields) {
      if (data[field] !== undefined) {
        updateData[field] = data[field];
      }
    }

    // 10. Generate a new slug if title changes.
    if (
      data.title !== undefined &&
      data.title !== existingBook.title
    ) {
      updateData.slug = createSlug(data.title);
    }

    // ======================================
    // PDF REPLACEMENT
    // ======================================

    let uploadRecord = null;

    if (data.uploadId) {
      // 11. Find verified upload belonging to this admin.
      uploadRecord = await BookUpload.findOne({
        _id: data.uploadId,
        adminId: user.id,
        status: "verified",
        expiresAt: { $gt: new Date() },
      }).lean();

      if (!uploadRecord) {
        return errorResponse(
          "Verified upload not found or expired. Upload and verify the PDF again.",
          404
        );
      }

      // 12. Only PDF replacement is supported.
      if (
        uploadRecord.format !== "PDF" ||
        uploadRecord.contentType !== "application/pdf" ||
        typeof uploadRecord.fileKey !== "string" ||
        !uploadRecord.fileKey.toLowerCase().endsWith(".pdf")
      ) {
        return errorResponse(
          "Only PDF replacement files are supported.",
          400
        );
      }

      // 13. Verify file in private B2 storage.
      try {
        await verifyBookUpload({
          fileKey: uploadRecord.fileKey,
          expectedFileSize: uploadRecord.fileSize,
          expectedContentType: "application/pdf",
        });
      } catch (error) {
        console.error("Replacement PDF verification failed:", error);

        return errorResponse(
          "The replacement PDF could not be verified.",
          409
        );
      }

      // 14. Only drafts can have their original PDF replaced.
      if (existingBook.status !== "draft") {
        return errorResponse(
          "Only draft books can have their original PDF replaced. Unpublish the book first.",
          409
        );
      }

      updateData.fileKey = uploadRecord.fileKey;
      updateData.fileName = uploadRecord.fileName;
      updateData.fileSize = uploadRecord.fileSize;
      updateData.format = "PDF";

      // The new PDF must be processed before reading.
      updateData.processingStatus = "pending";
      updateData.processedAt = null;
      updateData.processingError = null;
    }

    // ======================================
    // COVER REPLACEMENT
    // ======================================

    // 15. Upload new cover if provided.
    if (coverFile) {
      const coverBuffer = Buffer.from(
        await coverFile.arrayBuffer()
      );

      newCover = await uploadCover({
        fileBuffer: coverBuffer,
      });

      updateData.coverImage = {
        url: newCover.url,
        publicId: newCover.publicId,
      };
    }

    // 16. Check whether there is anything to update.
    if (Object.keys(updateData).length === 0) {
      return errorResponse("No changes were provided.", 400);
    }

    updateData.updatedBy = user.id;

    // ======================================
    // DATABASE TRANSACTION
    // ======================================

    session = await mongoose.startSession();

    let updatedBook = null;
    let oldFileKey = null;
    let oldCoverPublicId = null;

    await session.withTransaction(async () => {
      // 17. Read latest book inside transaction.
      const currentBook = await Book.findById(id).session(session);

      if (!currentBook) {
        throw createApiError("Book not found.", 404);
      }

      // 18. Prevent concurrent edits.
      if (
        String(currentBook.updatedAt) !==
        String(existingBook.updatedAt)
      ) {
        throw createApiError(
          "This book was changed by another request. Refresh and try again.",
          409
        );
      }

      // 19. Check active processing jobs before PDF replacement.
      if (uploadRecord) {
        if (currentBook.status !== "draft") {
          throw createApiError(
            "Only draft books can have their original PDF replaced.",
            409
          );
        }

        const activeJob = await BookProcessing.findOne({
          bookId: currentBook._id,
          status: { $in: ["queued", "processing"] },
        }).session(session);

        if (activeJob) {
          throw createApiError(
            "This book has an active processing job. Wait until processing finishes before replacing the PDF.",
            409
          );
        }

        // Each replacement gets a new asset version.
        updateData.assetVersion =
          Number(currentBook.assetVersion || 1) + 1;
      }

      // 20. Claim verified upload so it cannot be reused.
      if (uploadRecord) {
        const claimedUpload = await BookUpload.findOneAndUpdate(
          {
            _id: uploadRecord._id,
            adminId: user.id,
            status: "verified",
            expiresAt: { $gt: new Date() },
          },
          {
            $set: {
              status: "used",
              usedAt: new Date(),
            },
          },
          {
            returnDocument: "after",
            session,
          }
        );

        if (!claimedUpload) {
          throw createApiError(
            "This PDF upload has already been used or has expired.",
            409
          );
        }
      }

      // 21. Save old storage references.
      oldFileKey = currentBook.fileKey;
      oldCoverPublicId = currentBook.coverImage?.publicId || null;

      // 22. Update book using optimistic concurrency.
      updatedBook = await Book.findOneAndUpdate(
        {
          _id: id,
          updatedAt: currentBook.updatedAt,
        },
        {
          $set: updateData,
        },
        {
          returnDocument: "after",
          runValidators: true,
          session,
        }
      );

      if (!updatedBook) {
        throw createApiError(
          "The book could not be updated. Refresh and try again.",
          409
        );
      }
    });

    transactionCommitted = true;

    // ======================================
    // STORAGE CLEANUP
    // ======================================

    // 23. Delete old original PDF after database commit.
    if (
      uploadRecord &&
      oldFileKey &&
      oldFileKey !== uploadRecord.fileKey
    ) {
      try {
        await deleteBookFile(oldFileKey);
      } catch (error) {
        console.error("Old ebook cleanup failed:", error);
      }
    }

    // IMPORTANT:
    // We deliberately do not delete old processed assets here.
    // They are retained until a separate safe cleanup process removes them.

    // 24. Delete old cover after database commit.
    if (
      newCover &&
      oldCoverPublicId &&
      oldCoverPublicId !== newCover.publicId
    ) {
      try {
        await deleteBookCover(oldCoverPublicId);
      } catch (error) {
        console.error("Old cover cleanup failed:", error);
      }
    }

    // ======================================
    // SUCCESS RESPONSE
    // ======================================

    return NextResponse.json(
      {
        success: true,
        message: uploadRecord
          ? "Book updated successfully. The replacement PDF must be processed before it becomes available."
          : "Book updated successfully.",

        book: {
          id: updatedBook._id.toString(),
          title: updatedBook.title,
          slug: updatedBook.slug,
          author: updatedBook.author,
          description: updatedBook.description,
          category: updatedBook.category,

          coverImage: updatedBook.coverImage,

          price: updatedBook.price,
          currency: updatedBook.currency,

          format: updatedBook.format,
          fileName: updatedBook.fileName,
          fileSize: updatedBook.fileSize,

          language: updatedBook.language,
          pages: updatedBook.pages,
          publisher: updatedBook.publisher,
          publishedAt: updatedBook.publishedAt,
          isbn: updatedBook.isbn,

          isFeatured: updatedBook.isFeatured,

          status: updatedBook.status,
          processingStatus: updatedBook.processingStatus,
          assetVersion: updatedBook.assetVersion,
          processedAt: updatedBook.processedAt,
          publishedOn: updatedBook.publishedOn,

          updatedAt: updatedBook.updatedAt,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("Edit book error:", error);

    if (error.code === 11000) {
      return errorResponse(
        "A book with this slug already exists. Please try again.",
        409
      );
    }

    return errorResponse(
      error.statusCode
        ? error.message
        : "Unable to update book. Please try again.",
      error.statusCode || 500
    );
  } finally {
    // 25. Always close MongoDB session.
    if (session) {
      await session.endSession();
    }

    // 26. Remove newly uploaded cover if transaction failed.
    if (newCover && !transactionCommitted) {
      try {
        await deleteBookCover(newCover.publicId);
      } catch (error) {
        console.error("New cover cleanup failed:", error);
      }
    }
  }
}

// ==========================================
// GET: SINGLE BOOK (ADMIN)
// ==========================================

export async function GET(request, context) {
  try {
    // 1. Authenticate admin.
    const { response } = await requireAdmin();

    if (response) return response;

    // 2. Validate book ID.
    const { id } = await context.params;

    if (!mongoose.isValidObjectId(id)) {
      return errorResponse("Invalid book ID.", 400);
    }

    // 3. Connect to MongoDB.
    await dbConnect();

    // 4. Find book without exposing private storage keys.
    const book = await Book.findById(id)
      .select("-fileKey -processingError")
      .lean();

    if (!book) {
      return errorResponse("Book not found.", 404);
    }

    // 5. Return safe admin details.
    return NextResponse.json(
      {
        success: true,

        book: {
          id: book._id.toString(),

          title: book.title,
          slug: book.slug,
          author: book.author,
          description: book.description,

          category: book.category,

          coverImage: book.coverImage,

          price: book.price,
          currency: book.currency,

          format: book.format,
          fileName: book.fileName,
          fileSize: book.fileSize,

          language: book.language,
          pages: book.pages,
          publisher: book.publisher,
          publishedAt: book.publishedAt,
          isbn: book.isbn,

          previewEnabled: book.previewEnabled,
          previewPageLimit: book.previewPageLimit,

          isFeatured: book.isFeatured,

          status: book.status,
          processingStatus: book.processingStatus,
          assetVersion: book.assetVersion,
          processedAt: book.processedAt,

          publishedOn: book.publishedOn,

          totalSales: book.totalSales,
          totalViews: book.totalViews,
          averageRating: book.averageRating,
          totalReviews: book.totalReviews,

          createdBy: book.createdBy,
          updatedBy: book.updatedBy,

          createdAt: book.createdAt,
          updatedAt: book.updatedAt,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("Get single book error:", error);

    return errorResponse(
      "Unable to retrieve book details.",
      500
    );
  }
}

// ==========================================
// DELETE: DELETE BOOK (ADMIN)
// ==========================================

export async function DELETE(request, context) {
  let session = null;

  try {
    // 1. Authenticate admin.
    const { response } = await requireAdmin();

    if (response) return response;

    // 2. Validate request origin.
    if (!validateOrigin(request)) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Validate book ID.
    const { id } = await context.params;

    if (!mongoose.isValidObjectId(id)) {
      return errorResponse("Invalid book ID.", 400);
    }

    // 4. Connect to database.
    await dbConnect();

    const bookId = new mongoose.Types.ObjectId(id);

    let deletedBook = null;

    // Storage references are saved before deleting the database record.
    let fileKey = null;
    let coverPublicId = null;

    // ======================================
    // DATABASE TRANSACTION
    // ======================================

    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      // 5. Make sure the book exists.
      const book = await Book.findById(bookId).session(session);

      if (!book) {
        throw createApiError("Book not found.", 404);
      }

      // 6. Protect books that have been purchased.
      // Paid and refunded orders both count as purchase history.
      const purchase = await Order.findOne({
        "items.bookId": bookId,
        paymentStatus: { $in: ["paid", "refunded"] },
      })
        .select("_id")
        .session(session)
        .lean();

      if (purchase) {
        throw createApiError(
          "This book cannot be deleted because it has purchase history.",
          409
        );
      }

      // 7. Prevent deletion while processing is active.
      const activeJob = await BookProcessing.findOne({
        bookId,
        status: { $in: ["queued", "processing"] },
      })
        .select("_id")
        .session(session)
        .lean();

      if (activeJob) {
        throw createApiError(
          "This book cannot be deleted while PDF processing is queued or running. Wait for processing to finish.",
          409
        );
      }

      // 8. Save storage references.
      fileKey = book.fileKey || null;
      coverPublicId = book.coverImage?.publicId || null;

      // 9. Remove processing history for this book.
      await BookProcessing.deleteMany(
        { bookId },
        { session }
      );

      // 10. Delete the book record.
      deletedBook = await Book.findOneAndDelete(
        { _id: bookId },
        { session }
      );

      if (!deletedBook) {
        throw createApiError(
          "The book could not be deleted. Please try again.",
          409
        );
      }
    });

    // ======================================
    // STORAGE CLEANUP
    // ======================================

    // External storage cannot be part of a MongoDB transaction.
    // The database deletion has already succeeded at this point.

    const cleanupResults = {
      originalPdf: "not_required",
      processedAssets: "not_required",
      coverImage: "not_required",
    };

    // 11. Delete original PDF from private B2 storage.
    if (fileKey) {
      try {
        await deleteBookFile(fileKey);
        cleanupResults.originalPdf = "deleted";
      } catch (error) {
        console.error("Original PDF cleanup failed:", error);
        cleanupResults.originalPdf = "failed";
      }
    }

    // 12. Delete all processed PDF assets from private B2 storage.
    try {
      await deleteProcessedBookAssets(bookId.toString());
      cleanupResults.processedAssets = "deleted";
    } catch (error) {
      console.error("Processed PDF assets cleanup failed:", error);
      cleanupResults.processedAssets = "failed";
    }

    // 13. Delete cover from Cloudinary.
    if (coverPublicId) {
      try {
        await deleteBookCover(coverPublicId);
        cleanupResults.coverImage = "deleted";
      } catch (error) {
        console.error("Book cover cleanup failed:", error);
        cleanupResults.coverImage = "failed";
      }
    }

    const cleanupFailed = Object.values(cleanupResults).includes("failed");

    // ======================================
    // SUCCESS RESPONSE
    // ======================================

    return NextResponse.json(
      {
        success: true,
        message: cleanupFailed
          ? "The book was deleted from the database, but some storage files could not be deleted. Cleanup is still required."
          : "Book deleted successfully.",

        deletedBook: {
          id: deletedBook._id.toString(),
          title: deletedBook.title,
        },

        storageCleanup: cleanupResults,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("Delete book error:", error);

    return errorResponse(
      error.statusCode
        ? error.message
        : "Unable to delete book. Please try again.",
      error.statusCode || 500
    );
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}
