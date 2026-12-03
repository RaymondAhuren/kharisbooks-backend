
import { NextResponse } from "next/server";

import dbConnect from "@/lib/dbConnect";
import Book from "@/models/Book";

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
        "Cache-Control": "no-store",
      },
    }
  );
}

// ==========================================
// INPUT HELPERS
// ==========================================

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parsePositiveInteger(value, fallback, maximum = Infinity) {
  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return fallback;
  }

  return Math.min(parsed, maximum);
}

// ==========================================
// GET: PUBLIC BOOK LISTING
// ==========================================

export async function GET(request) {
  try {
    // 1. Read query parameters.
    const { searchParams } = new URL(request.url);

    const page = parsePositiveInteger(
      searchParams.get("page"),
      1
    );

    const limit = parsePositiveInteger(
      searchParams.get("limit"),
      12,
      50
    );

    const search = (searchParams.get("search") || "").trim();
    const category = searchParams.get("category");
    const sort = searchParams.get("sort") || "newest";
    const featured = searchParams.get("featured");

    // 2. Validate search length.
    if (search.length > 100) {
      return errorResponse(
        "Search cannot exceed 100 characters.",
        400
      );
    }

    // 3. Validate category.
    if (
      category &&
      !["Fiction", "Nonfiction"].includes(category)
    ) {
      return errorResponse(
        "Invalid category. Choose Fiction or Nonfiction.",
        400
      );
    }

    // 4. Validate featured parameter.
    if (
      featured !== null &&
      !["true", "false"].includes(featured)
    ) {
      return errorResponse(
        "Featured must be true or false.",
        400
      );
    }

    // 5. Define allowed sorting options.
    const sortOptions = {
      newest: { publishedOn: -1, createdAt: -1 },
      oldest: { publishedOn: 1, createdAt: 1 },
      "price-low": { price: 1 },
      "price-high": { price: -1 },
      popular: { totalSales: -1, totalViews: -1 },
      "title-az": { title: 1 },
    };

    if (!sortOptions[sort]) {
      return errorResponse(
        "Invalid sort option.",
        400
      );
    }

    // 6. Connect to MongoDB.
    await dbConnect();

    // ======================================
    // BUILD DATABASE FILTER
    // ======================================

    const filter = {
      status: "published",
      processingStatus: "ready",
    };

    // 7. Filter by category.
    if (category) {
      filter.category = category;
    }

    // 8. Filter featured books.
    if (featured === "true") {
      filter.isFeatured = true;
    }

    // 9. Search title, author and description.
    if (search) {
      const safeSearch = escapeRegex(search);

      filter.$or = [
        { title: { $regex: safeSearch, $options: "i" } },
        { author: { $regex: safeSearch, $options: "i" } },
        { description: { $regex: safeSearch, $options: "i" } },
      ];
    }

    // ======================================
    // PAGINATION
    // ======================================

    const skip = (page - 1) * limit;

    // 10. Get books and total count.
    const [books, totalBooks] = await Promise.all([
      Book.find(filter)
        .select(
          [
            "title",
            "slug",
            "author",
            "description",
            "category",
            "coverImage",
            "price",
            "currency",
            "format",
            "language",
            "pages",
            "publisher",
            "publishedAt",
            "isFeatured",
            "publishedOn",
            "totalSales",
            "averageRating",
            "totalReviews",
            "createdAt",
          ].join(" ")
        )
        .sort(sortOptions[sort])
        .skip(skip)
        .limit(limit)
        .lean(),

      Book.countDocuments(filter),
    ]);

    // 11. Calculate pagination details.
    const totalPages = Math.ceil(totalBooks / limit);

    // ======================================
    // SUCCESS RESPONSE
    // ======================================

    return NextResponse.json(
      {
        success: true,

        books: books.map((book) => ({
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
          language: book.language,
          pages: book.pages,

          publisher: book.publisher,
          publishedAt: book.publishedAt,

          isFeatured: book.isFeatured,

          publishedOn: book.publishedOn,

          totalSales: book.totalSales,
          averageRating: book.averageRating,
          totalReviews: book.totalReviews,

          createdAt: book.createdAt,
        })),

        pagination: {
          page,
          limit,
          totalBooks,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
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
    console.error("Public books API error:", error);

    return errorResponse(
      "Unable to retrieve books. Please try again.",
      500
    );
  }
}
