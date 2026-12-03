
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { HeadObjectCommand } from "@aws-sdk/client-s3";

import dbConnect from "@/lib/dbConnect";
import { requireAdmin } from "@/lib/auth/requireAdmin";

import Book from "@/models/Book";
import BookProcessing from "@/models/BookProcessing";

import s3Client, {
  B2_BUCKET_NAME,
} from "@/lib/storage/b2";

import { createProcessingJob } from "@/lib/books/createProcessingJob";

export const runtime = "nodejs";

// ==========================================
// RESPONSE HELPER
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

// ==========================================
// FILE KEY VALIDATION
// ==========================================

function isValidFileKey(fileKey) {
  return (
    typeof fileKey === "string" &&
    /^books\/[a-zA-Z0-9-]+\.pdf$/i.test(fileKey)
  );
}

// ==========================================
// POST: PUBLISH BOOK
// ==========================================

export async function POST(request, context) {
  let session;

  try {
    // 1. Authenticate admin.
    const { user, response } = await requireAdmin();

    if (response) {
      return response;
    }

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Validate book ID.
    const { id } = await context.params;

    if (!mongoose.isValidObjectId(id)) {
      return errorResponse("Invalid book ID.", 400);
    }

    // 4. Connect to MongoDB.
    await dbConnect();

    // 5. Find the book.
    const book = await Book.findById(id).lean();

    if (!book) {
      return errorResponse("Book not found.", 404);
    }

    // 6. Check current publishing status.
    if (book.status === "published") {
      return errorResponse(
        "This book has already been published.",
        409
      );
    }

    if (book.status !== "draft") {
      return errorResponse(
        "Only draft books can be published.",
        409
      );
    }

    // 7. Only PDF publishing is supported for now.
    if (book.format !== "PDF") {
      return errorResponse(
        "EPUB publishing is not available yet. EPUB processing must be implemented first.",
        400
      );
    }

    // 8. Validate the original file key.
    if (!isValidFileKey(book.fileKey)) {
      return errorResponse(
        "Invalid ebook storage information.",
        400
      );
    }

    // 9. Verify the original ebook exists in private B2 storage.
    let fileMetadata;

    try {
      fileMetadata = await s3Client.send(
        new HeadObjectCommand({
          Bucket: B2_BUCKET_NAME,
          Key: book.fileKey,
        })
      );
    } catch (error) {
      if (
        error.name === "NotFound" ||
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return errorResponse(
          "The ebook file could not be found in storage.",
          409
        );
      }

      console.error("B2 verification error:", error);

      return errorResponse(
        "Unable to verify the ebook file in storage.",
        503
      );
    }

    // 10. Verify file size and content type.
    if (
      fileMetadata.ContentLength !== book.fileSize ||
      fileMetadata.ContentType !== "application/pdf"
    ) {
      return errorResponse(
        "The stored ebook file does not match the book information.",
        409
      );
    }

    // 11. Check whether this book has already been processed.
    // This prevents unnecessary reprocessing of ready books.
    const alreadyReady =
      book.processingStatus === "ready" &&
      Number.isInteger(book.assetVersion) &&
      book.assetVersion > 0 &&
      Boolean(book.processedAt);

    // 12. Start a MongoDB transaction.
    session = await mongoose.startSession();

    let publishedBook;
    let processingJob = null;
    let jobAlreadyExists = false;

    await session.withTransaction(
      async () => {
        // 13. Atomically change the book from draft to published.
        // This also protects against simultaneous publish requests.
        publishedBook = await Book.findOneAndUpdate(
          {
            _id: id,
            status: "draft",
          },
          {
            $set: {
              status: "published",
              publishedOn: new Date(),
              updatedBy: user.id,
            },
          },
          {
            returnDocument: "after",
            runValidators: true,
            session,
          }
        );

        if (!publishedBook) {
          const currentBook = await Book.findById(id)
            .session(session)
            .lean();

          if (!currentBook) {
            const error = new Error("Book not found.");
            error.statusCode = 404;
            throw error;
          }

          const error = new Error(
            currentBook.status === "published"
              ? "This book has already been published."
              : "The book status has changed. Please refresh and try again."
          );

          error.statusCode = 409;
          throw error;
        }

        // 14. If the book is not already ready,
        // create or reuse its processing job.
        if (!alreadyReady) {
          const result = await createProcessingJob({
            bookId: id,
            adminId: user.id,
            session,
            verifyStorage: false,
          });

          processingJob = result.job;
          jobAlreadyExists = result.alreadyExists;

          // 15. Keep the book's processing status accurate.
          const nextProcessingStatus =
            processingJob.status === "processing"
              ? "processing"
              : "pending";

          publishedBook.processingStatus =
            nextProcessingStatus;

          await Book.updateOne(
            {
              _id: id,
              status: "published",
            },
            {
              $set: {
                processingStatus: nextProcessingStatus,
                processingError: null,
                updatedBy: user.id,
              },
            },
            {
              session,
            }
          );
        }
      },
      {
        readPreference: "primary",
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
      }
    );

    // 16. Transaction committed successfully.
    const responseJob = processingJob
      ? {
          id: processingJob._id.toString(),
          status: processingJob.status,
          assetVersion: processingJob.assetVersion,
          alreadyExists: jobAlreadyExists,
        }
      : null;

    return NextResponse.json(
      {
        success: true,
        message: alreadyReady
          ? "Book published successfully. Its reader assets are already available."
          : "Book published successfully. Ebook processing has been queued.",

        book: {
          id: publishedBook._id.toString(),
          title: publishedBook.title,
          slug: publishedBook.slug,
          category: publishedBook.category,
          price: publishedBook.price,
          currency: publishedBook.currency,
          format: publishedBook.format,
          status: publishedBook.status,
          processingStatus: alreadyReady
            ? "ready"
            : publishedBook.processingStatus,
          assetVersion: alreadyReady
            ? publishedBook.assetVersion
            : processingJob?.assetVersion ?? 0,
          publishedOn: publishedBook.publishedOn,
        },

        processing: responseJob,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("Publish book error:", error);

    return errorResponse(
      error.statusCode
        ? error.message
        : "Unable to publish book. Please try again.",
      error.statusCode || 500
    );
  } finally {
    // 17. Always close the MongoDB session.
    if (session) {
      await session.endSession();
    }
  }
}
