
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import dbConnect from "@/lib/dbConnect";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import Book from "@/models/Book";

export const runtime = "nodejs";

// ==========================================
// RESPONSE HELPER
// ==========================================

function errorResponse(message, status) {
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
// POST: UNPUBLISH BOOK
// ==========================================

export async function POST(request, context) {
  try {
    // 1. Check admin authentication.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Get and validate book ID.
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

    // 6. Check current status.
    if (book.status === "draft") {
      return errorResponse("This book is already a draft.", 409);
    }

    if (book.status !== "published") {
      return errorResponse(
        "Only published books can be unpublished.",
        409
      );
    }

    // 7. Change the book back to draft.
    const unpublishedBook = await Book.findOneAndUpdate(
      {
        _id: id,
        status: "published",
      },
      {
        $set: {
          status: "draft",
          publishedOn: null,
          updatedBy: user.id,
        },
      },
      {
  returnDocument: "after",
  runValidators: true,
}
    );

    // 8. Handle simultaneous requests.
    if (!unpublishedBook) {
      return errorResponse(
        "The book status has changed. Please refresh and try again.",
        409
      );
    }

    // 9. Return success.
    return NextResponse.json(
      {
        success: true,
        message: "Book unpublished successfully.",
        book: {
          id: unpublishedBook._id.toString(),
          title: unpublishedBook.title,
          slug: unpublishedBook.slug,
          category: unpublishedBook.category,
          price: unpublishedBook.price,
          currency: unpublishedBook.currency,
          format: unpublishedBook.format,
          status: unpublishedBook.status,
          publishedOn: unpublishedBook.publishedOn,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Unpublish book error:", error);

    return errorResponse(
      "Unable to unpublish book. Please try again.",
      500
    );
  }
}
