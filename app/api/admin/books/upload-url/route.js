
import { NextResponse } from "next/server";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";

import { requireAdmin } from "@/lib/auth/requireAdmin";

import BookUpload from "@/models/BookUpload";

import { createBookUploadUrl } from "@/lib/storage/createBookUploadUrl";

export const runtime = "nodejs";

// Upload URL lasts 5 minutes.
// Upload record remains available for 15 minutes.
const UPLOAD_RECORD_DURATION = 15 * 60 * 1000;

// ==========================================
// VALIDATION
// ==========================================

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),

  fileSize: z.number().int().positive(),

  contentType: z.enum([
    "application/pdf",
    // "application/epub+zip",
  ]),
});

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
// POST: CREATE BOOK UPLOAD URL
// ==========================================

export async function POST(request) {
  try {
    // 1. Verify admin access.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse(
        "Invalid request origin.",
        403
      );
    }

    // 3. Read request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return errorResponse(
        "Invalid request body.",
        400
      );
    }

    // 4. Validate request data.
    const validation = uploadSchema.safeParse(body);

    if (!validation.success) {
      return errorResponse(
        validation.error.issues[0]?.message ||
          "Invalid upload details.",
        400
      );
    }

    const { fileName, fileSize, contentType } =
      validation.data;

    // 5. Connect to MongoDB.
    await dbConnect();

    // 6. Generate temporary B2 upload URL.
    const upload = await createBookUploadUrl({
      fileName,
      fileSize,
      contentType,
    });

    // 7. Record the upload in MongoDB.
    const uploadRecord = await BookUpload.create({
      adminId: user.id,

      fileKey: upload.fileKey,

      fileName: upload.fileName,

      fileSize: upload.fileSize,

      format: upload.format,

      contentType: upload.contentType,

      status: "pending",

      expiresAt: new Date(
        Date.now() + UPLOAD_RECORD_DURATION
      ),
    });

    // 8. Return upload information.
    return NextResponse.json(
      {
        success: true,
        message: "Upload URL created successfully.",

        upload: {
          uploadId: uploadRecord._id.toString(),

          uploadUrl: upload.uploadUrl,

          fileKey: upload.fileKey,

          fileName: upload.fileName,

          fileSize: upload.fileSize,

          format: upload.format,

          contentType: upload.contentType,

          expiresIn: upload.expiresIn,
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
    console.error("Book upload URL error:", error);

    const clientErrors = [
      "Only PDF files are allowed.",
      "Invalid ebook file type.",
      "Invalid ebook file size.",
      "Invalid ebook file name.",
    ];

    const isClientError = clientErrors.includes(
      error.message
    );

    return errorResponse(
      isClientError
        ? error.message
        : "Unable to create ebook upload URL.",
      isClientError ? 400 : 500
    );
  }
}
