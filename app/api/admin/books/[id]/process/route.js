
import { NextResponse } from "next/server";

import dbConnect from "@/lib/dbConnect";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { createProcessingJob } from "@/lib/books/createProcessingJob";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  try {
    // 1. Check that the request comes from our own application.
    const origin = request.headers.get("origin");
    const expectedOrigin = new URL(request.url).origin;

    if (origin !== expectedOrigin) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid request origin.",
        },
        {
          status: 403,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 2. Check admin authentication.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 3. Connect to MongoDB.
    await dbConnect();

    // 4. Get the book ID from the URL.
    const { id } = await params;

    // 5. Create or retrieve the processing job.
    const result = await createProcessingJob({
      bookId: id,
      adminId: user.id,
    });

    // 6. Return safe job information.
    return NextResponse.json(
      {
        success: true,
        message: result.alreadyExists
          ? "A processing job already exists for this book."
          : "Book processing job created successfully.",

        alreadyExists: result.alreadyExists,

        job: {
          id: result.job._id,
          bookId: result.job.bookId,
          assetVersion: result.job.assetVersion,
          format: result.job.format,
          status: result.job.status,
          attempts: result.job.attempts,
          createdAt: result.job.createdAt,
        },
      },
      {
        status: result.alreadyExists ? 200 : 202,
        headers: { "Cache-Control": "no-store" },
      }
    );
  } catch (error) {
    console.error("Create book processing job error:", error);

    return NextResponse.json(
      {
        success: false,
        message: error.statusCode
          ? error.message
          : "Something went wrong while creating the processing job.",
      },
      {
        status: error.statusCode || 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
