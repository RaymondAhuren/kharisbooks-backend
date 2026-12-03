
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import { requireAdmin } from "@/lib/auth/requireAdmin";

import Book from "@/models/Book";
import BookUpload from "@/models/BookUpload";

import { uploadCover } from "@/lib/storage/uploadCover";
import { deleteBookCover } from "@/lib/storage/deleteBook";

export const runtime = "nodejs";


const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

// Prevent special characters from changing the MongoDB regex.
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Keep cover uploads below the Vercel request body limit.
const MAX_COVER_SIZE = 4 * 1024 * 1024;

const bookSchema = z.object({
  uploadId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid upload ID."),

  title: z.string().trim().min(1).max(200),
  author: z.string().trim().min(1).max(150),
  description: z.string().trim().min(1).max(20000),

  category: z.enum(["Fiction", "Nonfiction"]),

  // Price is stored in pesewas, not Ghana cedis.
  price: z.coerce.number().int().min(0).safe(),

  language: z.string().trim().min(1).max(80).default("English"),

pages: z.preprocess(
  (value) => value == null || value === "" ? undefined : value,
  z.coerce.number().int().positive().optional()
),

publisher: z.preprocess(
  (value) => value == null || value === "" ? undefined : value,
  z.string().trim().max(150).optional()
),

publishedAt: z.preprocess(
  (value) => value == null || value === "" ? undefined : value,
  z.coerce.date().optional()
),

isbn: z.preprocess(
  (value) => value == null || value === "" ? undefined : value,
  z.string().trim().max(30).optional()
),

  isFeatured: z.enum(["true", "false"]).default("false").transform(
    (value) => value === "true"
  ),
});

function errorResponse(message, status) {
  return NextResponse.json(
    { success: false, message },
    {
      status,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}

function createSlug(title) {
  const baseSlug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 180);

  return `${baseSlug}-${randomUUID().slice(0, 8)}`;
}

export async function POST(request) {
  let uploadedCover = null;
  let session = null;

  try {
    // 1. Authenticate admin.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Read multipart/form-data.
    let formData;

    try {
      formData = await request.formData();
    } catch {
      return errorResponse("Invalid form data.", 400);
    }

    const coverFile = formData.get("cover");

    if (
      !coverFile ||
      typeof coverFile === "string" ||
      typeof coverFile.arrayBuffer !== "function"
    ) {
      return errorResponse("A book cover image is required.", 400);
    }

    if (coverFile.size === 0 || coverFile.size > MAX_COVER_SIZE) {
      return errorResponse(
        "Cover image must be between 1 byte and 4 MB.",
        400
      );
    }

    if (
      !["image/jpeg", "image/png", "image/webp"].includes(coverFile.type)
    ) {
      return errorResponse(
        "Only JPEG, PNG and WEBP cover images are allowed.",
        400
      );
    }

    // 4. Validate book details.
    const validation = bookSchema.safeParse({
      uploadId: formData.get("uploadId"),
      title: formData.get("title"),
      author: formData.get("author"),
      description: formData.get("description"),
      category: formData.get("category"),
      price: formData.get("price"),
      language: formData.get("language") || "English",
      pages: formData.get("pages"),
      publisher: formData.get("publisher"),
      publishedAt: formData.get("publishedAt"),
      isbn: formData.get("isbn"),
      isFeatured: formData.get("isFeatured") || "false",
    });

    if (!validation.success) {
      return errorResponse(
        validation.error.issues[0]?.message || "Invalid book information.",
        400
      );
    }

    const data = validation.data;

    await dbConnect();

    // 5. Find a verified upload belonging to this admin.
    const uploadRecord = await BookUpload.findOne({
      _id: data.uploadId,
      adminId: user.id,
      status: "verified",
      expiresAt: { $gt: new Date() },
    });

    if (!uploadRecord) {
      return errorResponse(
        "Verified ebook upload not found or expired.",
        404
      );
    }

    // 6. Upload the cover to Cloudinary.
    const coverBuffer = Buffer.from(await coverFile.arrayBuffer());

    uploadedCover = await uploadCover({
      fileBuffer: coverBuffer,
    });

    // 7. Create the book and consume the upload atomically.
    session = await mongoose.startSession();

    let createdBook;

    await session.withTransaction(async () => {
      // Only one request can consume this verified upload.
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
          new: true,
          session,
        }
      );

      if (!claimedUpload) {
        throw new Error("UPLOAD_ALREADY_USED");
      }

      const bookData = {
        title: data.title,
        slug: createSlug(data.title),
        author: data.author,
        description: data.description,
        category: data.category,

        coverImage: {
          url: uploadedCover.url,
          publicId: uploadedCover.publicId,
        },

        price: data.price,
        currency: "GHS",

        format: claimedUpload.format,
        fileKey: claimedUpload.fileKey,
        fileName: claimedUpload.fileName,
        fileSize: claimedUpload.fileSize,

        language: data.language,
        pages: data.pages,
        publisher: data.publisher,
        publishedAt: data.publishedAt,
        isbn: data.isbn,

        isFeatured: data.isFeatured,

        status: "draft",
        publishedOn: null,

        totalSales: 0,
        totalViews: 0,
        averageRating: 0,
        totalReviews: 0,

        createdBy: user.id,
        updatedBy: user.id,
      };

      const books = await Book.create([bookData], { session });

      createdBook = books[0];
    });

    // 8. Return the created book.
    return NextResponse.json(
      {
        success: true,
        message: "Book created successfully.",
        book: {
          id: createdBook._id.toString(),
          title: createdBook.title,
          slug: createdBook.slug,
          author: createdBook.author,
          category: createdBook.category,
          price: createdBook.price,
          currency: createdBook.currency,
          format: createdBook.format,
          coverImage: createdBook.coverImage,
          status: createdBook.status,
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
    console.error("Create book error:", error);

    // If database creation failed, remove the uploaded cover.
    if (uploadedCover?.publicId) {
      try {
        await deleteBookCover(uploadedCover.publicId);
      } catch (cleanupError) {
        console.error("Cover cleanup failed:", cleanupError);
      }
    }

    if (error.message === "UPLOAD_ALREADY_USED") {
      return errorResponse(
        "This ebook upload has already been used.",
        409
      );
    }

    if (error.code === 11000) {
      return errorResponse(
        "A book with this unique information already exists.",
        409
      );
    }

    return errorResponse(
      "Unable to create the book. Please try again.",
      500
    );
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}


export async function GET(request) {
  try {
    // 1. Check admin authentication
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Read query parameters
    const { searchParams } = new URL(request.url);

    const search = (searchParams.get("search") || "").trim();
    const category = searchParams.get("category");
    const status = searchParams.get("status");
    const sort = searchParams.get("sort") || "newest";

    const page = Number(searchParams.get("page") || 1);
    const limit = Number(searchParams.get("limit") || 12);

    // 3. Validate pagination
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid page or limit. Limit must be between 1 and 50.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // 4. Validate search length
    if (search.length > 100) {
      return NextResponse.json(
        {
          success: false,
          message: "Search cannot exceed 100 characters.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // 5. Validate category
    const allowedCategories = ["Fiction", "Nonfiction"];

    if (category && !allowedCategories.includes(category)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid book category.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // 6. Validate status
    const allowedStatuses = ["draft", "published", "archived"];

    if (status && !allowedStatuses.includes(status)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid book status.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // 7. Validate sorting
    const sortOptions = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "price-low-high": { price: 1 },
      "price-high-low": { price: -1 },
      "title-asc": { title: 1 },
      "title-desc": { title: -1 },
    };

    if (!sortOptions[sort]) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid sorting option.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // 8. Connect to database
    await dbConnect();

    // 9. Build database filters
    const filter = {};

    if (category) {
      filter.category = category;
    }

    if (status) {
      filter.status = status;
    }

    if (search) {
      const searchRegex = new RegExp(escapeRegex(search), "i");

      filter.$or = [
        { title: searchRegex },
        { author: searchRegex },
        { isbn: searchRegex },
        { slug: searchRegex },
      ];
    }

    // 10. Calculate pagination
    const skip = (page - 1) * limit;

    // 11. Retrieve books and total count
    const [books, totalBooks] = await Promise.all([
      Book.find(filter)
        .select(
          [
            "title",
            "slug",
            "author",
            "description",
            "category",
            "coverImage.url",
            "price",
            "currency",
            "format",
            "fileName",
            "fileSize",
            "language",
            "pages",
            "publisher",
            "publishedAt",
            "isbn",
            "isFeatured",
            "status",
            "publishedOn",
            "totalSales",
            "totalViews",
            "averageRating",
            "totalReviews",
            "createdAt",
            "updatedAt",
          ].join(" ")
        )
        .sort(sortOptions[sort])
        .skip(skip)
        .limit(limit)
        .lean(),

      Book.countDocuments(filter),
    ]);

    // 12. Calculate pagination information
    const totalPages = Math.ceil(totalBooks / limit);

    return NextResponse.json(
      {
        success: true,
        message: "Books retrieved successfully.",
        books,
        pagination: {
          currentPage: page,
          limit,
          totalBooks,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
        filters: {
          search,
          category: category || "all",
          status: status || "all",
          sort,
        },
      },
      {
        status: 200,
        headers: noStoreHeaders,
      }
    );
  } catch (error) {
    console.error("Admin book listing error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to retrieve books. Please try again.",
      },
      {
        status: 500,
        headers: noStoreHeaders,
      }
    );
  }
}

export async function DELETE(request, { params }) {
  let session = null;

  try {
    // 1. Authenticate admin.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Get and validate book ID.
    const { id } = await params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return errorResponse("Invalid book ID.", 400);
    }

    await dbConnect();

    // 4. Find the book.
    const book = await Book.findById(id).select(
      "_id title fileKey coverImage.publicId"
    );

    if (!book) {
      return errorResponse("Book not found.", 404);
    }

    // 5. Check whether the book has ever been successfully purchased.
    // This also checks guest orders because they use the same Order model.
    const existingPurchase = await Order.exists({
      "items.bookId": book._id,
      paymentStatus: "paid",
    });

    if (existingPurchase) {
      return errorResponse(
        "This book cannot be deleted because it has already been purchased.",
        409
      );
    }

    // 6. Do not delete a book while its PDF is being processed.
    const activeJob = await BookProcessing.exists({
      bookId: book._id,
      status: { $in: ["queued", "processing"] },
    });

    if (activeJob) {
      return errorResponse(
        "This book cannot be deleted while PDF processing is active. Try again after processing finishes.",
        409
      );
    }

    // 7. Delete the book and its processing records atomically.
    session = await mongoose.startSession();

    let deletedBook = null;

    await session.withTransaction(async () => {
      // Recheck purchases inside the transaction.
      const purchaseInsideTransaction = await Order.exists({
        "items.bookId": book._id,
        paymentStatus: "paid",
      }).session(session);

      if (purchaseInsideTransaction) {
        throw new Error("BOOK_HAS_PURCHASES");
      }

      // Recheck active processing jobs.
      const activeJobInsideTransaction = await BookProcessing.exists({
        bookId: book._id,
        status: { $in: ["queued", "processing"] },
      }).session(session);

      if (activeJobInsideTransaction) {
        throw new Error("BOOK_PROCESSING_ACTIVE");
      }

      // Delete processing history for this book.
      await BookProcessing.deleteMany(
        { bookId: book._id },
        { session }
      );

      // Delete the book itself.
      deletedBook = await Book.findOneAndDelete(
        { _id: book._id },
        { session }
      );

      if (!deletedBook) {
        throw new Error("BOOK_NOT_FOUND");
      }
    });

    // 8. MongoDB deletion succeeded. Now clean up external storage.
    // Storage cleanup is kept outside the transaction because B2 and
    // Cloudinary cannot participate in a MongoDB transaction.
    const cleanupErrors = [];

    // Delete the original private PDF.
    if (deletedBook.fileKey) {
      try {
        await deleteBookFile(deletedBook.fileKey);
      } catch (error) {
        console.error("Original PDF cleanup failed:", error);
        cleanupErrors.push("original PDF");
      }
    }

    // Delete all processed, encrypted PDF pages and manifests.
    try {
      await deleteProcessedBookAssets(deletedBook._id.toString());
    } catch (error) {
      console.error("Processed PDF cleanup failed:", error);
      cleanupErrors.push("processed PDF assets");
    }

    // Delete the cover image from Cloudinary.
    if (deletedBook.coverImage?.publicId) {
      try {
        await deleteBookCover(deletedBook.coverImage.publicId);
      } catch (error) {
        console.error("Book cover cleanup failed:", error);
        cleanupErrors.push("cover image");
      }
    }

    // 9. Return the result.
    return NextResponse.json(
      {
        success: true,
        message: cleanupErrors.length
          ? "Book deleted from the database, but some storage files could not be deleted."
          : "Book and its files deleted successfully.",
        deletedBook: {
          id: deletedBook._id.toString(),
          title: deletedBook.title,
        },
        storageCleanup: {
          completed: cleanupErrors.length === 0,
          pending: cleanupErrors,
        },
      },
      {
        status: 200,
        headers: noStoreHeaders,
      }
    );
  } catch (error) {
    console.error("Delete book error:", error);

    if (error.message === "BOOK_HAS_PURCHASES") {
      return errorResponse(
        "This book cannot be deleted because it has already been purchased.",
        409
      );
    }

    if (error.message === "BOOK_PROCESSING_ACTIVE") {
      return errorResponse(
        "This book cannot be deleted while PDF processing is active.",
        409
      );
    }

    if (error.message === "BOOK_NOT_FOUND") {
      return errorResponse("Book not found.", 404);
    }

    return errorResponse(
      "Unable to delete the book. Please try again.",
      500
    );
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}