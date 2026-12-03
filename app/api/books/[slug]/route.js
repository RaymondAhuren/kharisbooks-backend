
import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Book from "@/models/Book";

// Standard error response
function errorResponse(message, status = 500) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    { status }
  );
}

export async function GET(request, context) {
  try {
    // Connect to MongoDB
    await dbConnect();

    // Get the slug from the URL
    const { slug } = await context.params;

    // Validate the slug
    if (
      typeof slug !== "string" ||
      slug.length < 3 ||
      slug.length > 160 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ) {
      return errorResponse("Invalid book slug.", 400);
    }

    // Find a published and successfully processed book
    const book = await Book.findOne({
      slug,
      status: "published",
      processingStatus: "ready",
    })
      .select([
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
        "isbn",
        "previewEnabled",
        "previewPageLimit",
        "isFeatured",
        "publishedOn",
        "totalSales",
        "averageRating",
        "totalReviews",
        "createdAt",
      ].join(" "))
      .lean();

    // Do not reveal whether an unpublished book exists
    if (!book) {
      return errorResponse("Book not found.", 404);
    }

    // Prepare safe public book information
    const publicBook = {
      id: book._id.toString(),
      title: book.title,
      slug: book.slug,
      author: book.author,
      description: book.description,
      category: book.category,

      // Only return the image URL, not Cloudinary's public ID
      coverImage: book.coverImage?.url
        ? { url: book.coverImage.url }
        : null,

      // Price is stored in pesewas
      price: book.price,
      currency: book.currency,

      format: book.format,
      language: book.language,
      pages: book.pages,
      publisher: book.publisher,
      publishedAt: book.publishedAt,
      isbn: book.isbn,

      // Public preview settings
      previewEnabled: book.previewEnabled,
      previewPageLimit: book.previewPageLimit,

      isFeatured: book.isFeatured,
      publishedOn: book.publishedOn,
      totalSales: book.totalSales,
      averageRating: book.averageRating,
      totalReviews: book.totalReviews,
      createdAt: book.createdAt,
    };

    return NextResponse.json(
      {
        success: true,
        book: publicBook,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Get public book error:", error);

    return errorResponse(
      "Unable to retrieve book. Please try again.",
      500
    );
  }
}
