
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { randomBytes, randomUUID } from "crypto";

import Book from "@/models/Book";
import Order from "@/models/Order";

// IMPORTANT:
// Change this import path if your getCurrentUser
// helper is stored in a different file.
import { getCurrentUser } from "@/lib/auth/getCurrentUser";

// Maximum number of books in one order.
const MAX_BOOKS_PER_ORDER = 20;

// Standard error response.
function errorResponse(message, status = 500) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    { status }
  );
}

// Generate a readable order number.
function generateOrderNumber() {
  const date = Date.now();
  const random = randomBytes(3).toString("hex").toUpperCase();

  return `KB-${date}-${random}`;
}

// Generate a unique Paystack payment reference.
function generatePaymentReference() {
  return `KB_${randomUUID().replace(/-/g, "")}`;
}

export async function POST(request) {
  try {
    // 1. Authenticate the customer.
    const user = await getCurrentUser();

    if (!user) {
      return errorResponse(
        "Please log in to purchase a book.",
        401
      );
    }

    // Only customers can make purchases.
    if (user.role !== "customer") {
      return errorResponse(
        "You are not allowed to make purchases.",
        403
      );
    }

    // 2. Validate the customer information.
    if (
      !user.id ||
      !user.name?.trim() ||
      !user.email?.trim()
    ) {
      return errorResponse(
        "Your account information is incomplete.",
        400
      );
    }

    // 3. Read the request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid JSON request body.", 400);
    }

    const { bookIds } = body;

    // 4. Validate book IDs.
    if (
      !Array.isArray(bookIds) ||
      bookIds.length === 0 ||
      bookIds.length > MAX_BOOKS_PER_ORDER
    ) {
      return errorResponse(
        `Please provide between 1 and ${MAX_BOOKS_PER_ORDER} book IDs.`,
        400
      );
    }

    // Make sure all IDs are valid MongoDB ObjectIds.
    if (
      !bookIds.every(
        (id) =>
          typeof id === "string" &&
          mongoose.isValidObjectId(id)
      )
    ) {
      return errorResponse(
        "One or more book IDs are invalid.",
        400
      );
    }

    // Prevent the same book from appearing twice.
    const uniqueBookIds = [...new Set(bookIds)];

    if (uniqueBookIds.length !== bookIds.length) {
      return errorResponse(
        "You cannot add the same book more than once.",
        400
      );
    }

    // 5. Find the requested books.
    // Never trust prices supplied by the frontend.
    const books = await Book.find({
      _id: { $in: uniqueBookIds },
      status: "published",
      processingStatus: "ready",
    })
      .select(
        "_id title author coverImage price currency"
      )
      .lean();

    // Make sure every requested book is available.
    if (books.length !== uniqueBookIds.length) {
      return errorResponse(
        "One or more books are unavailable.",
        404
      );
    }

    // 6. Check that every book has a valid price.
    for (const book of books) {
      if (
        !Number.isSafeInteger(book.price) ||
        book.price < 0 ||
        book.currency !== "GHS"
      ) {
        console.error(
          "Invalid book price or currency:",
          book._id
        );

        return errorResponse(
          "One or more books have invalid pricing.",
          500
        );
      }
    }

    // 7. Create order item snapshots.
    // These details remain the same even if an admin
    // edits the book after the customer purchases it.
    const items = books.map((book) => ({
      bookId: book._id,
      title: book.title,
      author: book.author,
      coverImage: book.coverImage?.url || null,
      price: book.price,
    }));

    // 8. Calculate the total in pesewas.
    const subtotal = items.reduce(
      (total, item) => total + item.price,
      0
    );

    if (!Number.isSafeInteger(subtotal)) {
      return errorResponse(
        "Order amount is too large.",
        400
      );
    }

    // Currently, there are no additional checkout fees.
    const totalAmount = subtotal;

    // 9. Generate order identifiers.
    const orderNumber = generateOrderNumber();
    const paymentReference = generatePaymentReference();

    // 10. Save the pending order.
    const order = await Order.create({
      orderNumber,

      userId: user.id,

      customer: {
        name: user.name.trim(),
        email: user.email.trim().toLowerCase(),
      },

      items,

      subtotal,
      totalAmount,

      currency: "GHS",
      paymentMethod: "paystack",
      paymentStatus: "pending",

      paymentReference,
    });

    // 11. Return safe order information.
    return NextResponse.json(
      {
        success: true,
        message: "Order created successfully.",

        order: {
          id: order._id.toString(),
          orderNumber: order.orderNumber,
          paymentReference: order.paymentReference,

          items: order.items.map((item) => ({
            bookId: item.bookId.toString(),
            title: item.title,
            author: item.author,
            coverImage: item.coverImage,
            price: item.price,
          })),

          subtotal: order.subtotal,
          totalAmount: order.totalAmount,
          currency: order.currency,
          paymentStatus: order.paymentStatus,
          createdAt: order.createdAt,
        },
      },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Create order error:", error);

    return errorResponse(
      "Unable to create your order. Please try again.",
      500
    );
  }
}
