
import "server-only";

import { GetObjectCommand } from "@aws-sdk/client-s3";

import dbConnect from "@/lib/dbConnect";
import Book from "@/models/Book";
import BookProcessing from "@/models/BookProcessing";

import s3Client, { B2_BUCKET_NAME } from "@/lib/storage/b2Worker";

import {
  decryptBookAsset,
} from "@/lib/security/bookAssetEncryption";

// ==========================================
// CONFIGURATION
// ==========================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ENCRYPTED_PAGE_SIZE = 25 * 1024 * 1024;

// ==========================================
// JSON RESPONSE
// ==========================================

function jsonResponse(message, status) {
  return Response.json(
    {
      success: false,
      message,
    },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
      },
    }
  );
}

// ==========================================
// CALCULATE PREVIEW PAGE LIMIT
// ==========================================

function getPreviewPageLimit(book, totalPages) {
  let limit;

  if (
    Number.isInteger(book.previewPageLimit) &&
    book.previewPageLimit >= 5 &&
    book.previewPageLimit <= 15
  ) {
    limit = book.previewPageLimit;
  } else {
    // Automatic preview:
    // 10% of total pages, minimum 5, maximum 15.

    limit = Math.ceil(totalPages * 0.1);

    limit = Math.min(15, Math.max(5, limit));
  }

  // Never allow more pages than the PDF contains.

  return Math.min(limit, totalPages);
}

// ==========================================
// VALIDATE PROCESSED STORAGE PREFIX
// ==========================================

function isValidProcessedPrefix(job, bookId, assetVersion) {
  if (
    !Number.isInteger(job.attempts) ||
    job.attempts < 1
  ) {
    return false;
  }

  const expectedPrefix =
    `processed/books/${bookId}/v${assetVersion}/attempt-${job.attempts}/`;

  return job.processedPrefix === expectedPrefix;
}

// ==========================================
// GET PREVIEW PAGE
// ==========================================

export async function GET(request, context) {
  let encryptedBuffer = null;
  let decryptedBuffer = null;

  try {
    // ======================================
    // 1. GET ROUTE PARAMETERS
    // ======================================

    const { slug, page } = await context.params;

    if (
      typeof slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ) {
      return jsonResponse("Invalid book address.", 400);
    }

    if (
      typeof page !== "string" ||
      !/^[1-9]\d{0,3}$/.test(page)
    ) {
      return jsonResponse("Invalid page number.", 400);
    }

    const pageNumber = Number(page);

    if (
      !Number.isSafeInteger(pageNumber) ||
      pageNumber > 2000
    ) {
      return jsonResponse("Invalid page number.", 400);
    }

    // ======================================
    // 2. CONNECT TO DATABASE
    // ======================================

    await dbConnect();

    // ======================================
    // 3. FIND PUBLISHED BOOK
    // ======================================

    const book = await Book.findOne({
      slug,
      status: "published",
      processingStatus: "ready",
      format: "PDF",
    })
      .select(
        "_id assetVersion previewEnabled previewPageLimit"
      )
      .lean();

    if (!book) {
      return jsonResponse("Book not found.", 404);
    }

    // ======================================
    // 4. CHECK PREVIEW SETTINGS
    // ======================================

    if (book.previewEnabled !== true) {
      return jsonResponse(
        "Free preview is not available for this book.",
        403
      );
    }

    // ======================================
    // 5. FIND COMPLETED PROCESSING JOB
    // ======================================

    const processingJob = await BookProcessing.findOne({
      bookId: book._id,
      assetVersion: book.assetVersion,
      status: "completed",
      format: "PDF",
    })
      .select(
        "processedPrefix pageCount attempts"
      )
      .lean();

    if (!processingJob) {
      return jsonResponse(
        "Processed book pages are not available.",
        503
      );
    }

    // ======================================
    // 6. VALIDATE PROCESSING INFORMATION
    // ======================================

    if (
      !Number.isInteger(processingJob.pageCount) ||
      processingJob.pageCount < 1 ||
      processingJob.pageCount > 2000
    ) {
      console.error(
        "Invalid PDF page count:",
        book._id.toString()
      );

      return jsonResponse(
        "Book reading assets are unavailable.",
        500
      );
    }

    const bookId = book._id.toString();

    if (
      !isValidProcessedPrefix(
        processingJob,
        bookId,
        book.assetVersion
      )
    ) {
      console.error(
        "Invalid processed PDF prefix:",
        bookId
      );

      return jsonResponse(
        "Book reading assets are unavailable.",
        500
      );
    }

    const totalPages = processingJob.pageCount;

    // ======================================
    // 7. CHECK REQUESTED PAGE
    // ======================================

    if (pageNumber > totalPages) {
      return jsonResponse(
        "This page does not exist.",
        404
      );
    }

    const previewLimit = getPreviewPageLimit(
      book,
      totalPages
    );

    if (pageNumber > previewLimit) {
      return jsonResponse(
        "This page is outside the free preview. Purchase the book to continue reading.",
        403
      );
    }

    // ======================================
    // 8. BUILD PRIVATE B2 PAGE KEY
    // ======================================

    const fileName =
      `page-${String(pageNumber).padStart(4, "0")}.webp.enc`;

    const pageKey =
      `${processingJob.processedPrefix}pages/${fileName}`;

    // The browser never supplies or receives this key.

    // ======================================
    // 9. DOWNLOAD ENCRYPTED PAGE
    // ======================================

    const b2Response = await s3Client.send(
      new GetObjectCommand({
        Bucket: B2_BUCKET_NAME,
        Key: pageKey,
      })
    );

    if (!b2Response.Body) {
      return jsonResponse(
        "Preview page could not be found.",
        404
      );
    }

    if (
      Number.isFinite(b2Response.ContentLength) &&
      (
        b2Response.ContentLength <= 0 ||
        b2Response.ContentLength > MAX_ENCRYPTED_PAGE_SIZE
      )
    ) {
      return jsonResponse(
        "Preview page has an invalid file size.",
        500
      );
    }

    const pageBytes =
      await b2Response.Body.transformToByteArray();

    if (
      !pageBytes ||
      pageBytes.length === 0 ||
      pageBytes.length > MAX_ENCRYPTED_PAGE_SIZE
    ) {
      pageBytes?.fill(0);

      return jsonResponse(
        "Preview page has an invalid file size.",
        500
      );
    }

    encryptedBuffer = Buffer.from(
      pageBytes.buffer,
      pageBytes.byteOffset,
      pageBytes.byteLength
    );

    // ======================================
    // 10. DECRYPT PAGE
    // ======================================

    decryptedBuffer = decryptBookAsset(
      encryptedBuffer
    );

    // Clear encrypted bytes after decryption.

    encryptedBuffer.fill(0);
    encryptedBuffer = null;

    if (
      !Buffer.isBuffer(decryptedBuffer) ||
      decryptedBuffer.length === 0
    ) {
      return jsonResponse(
        "Unable to read preview page.",
        500
      );
    }

    // ======================================
    // 11. RETURN WEBP IMAGE
    // ======================================

    // Copy the decrypted bytes into a response buffer.
    // This allows us to clear the temporary Buffer.

    const imageBytes = new Uint8Array(
      decryptedBuffer
    );

    decryptedBuffer.fill(0);
    decryptedBuffer = null;

    return new Response(imageBytes, {
      status: 200,

      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(imageBytes.byteLength),

        "Cache-Control": "private, no-store, max-age=0",
        "Pragma": "no-cache",
        "Expires": "0",

        "X-Content-Type-Options": "nosniff",

        "X-Book-Preview": "true",
        "X-Preview-Page": String(pageNumber),
        "X-Preview-Limit": String(previewLimit),
        "X-Total-Pages": String(totalPages),
      },
    });
  } catch (error) {
    console.error(
      "Book preview API error:",
      error
    );

    // Clear temporary encrypted/decrypted buffers.

    if (encryptedBuffer) {
      encryptedBuffer.fill(0);
    }

    if (decryptedBuffer) {
      decryptedBuffer.fill(0);
    }

    // Avoid exposing B2 or encryption details.

    if (
      error?.name === "NoSuchKey" ||
      error?.name === "NotFound"
    ) {
      return jsonResponse(
        "Preview page could not be found.",
        404
      );
    }

    return jsonResponse(
      "Unable to load preview page. Please try again.",
      500
    );
  }
}
