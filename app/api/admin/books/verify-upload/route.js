import { NextResponse } from "next/server";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import BookUpload from "@/models/BookUpload";
import { verifyBookUpload } from "@/lib/storage/verifyBookUpload";

export const runtime = "nodejs";

const uploadSchema = z.object({
  uploadId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid upload ID."),
});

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

export async function POST(request) {
  try {
    // 1. Confirm that the user is an admin.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 3. Read and validate request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid request body.", 400);
    }

    const validation = uploadSchema.safeParse(body);

    if (!validation.success) {
      return errorResponse(
        validation.error.issues[0]?.message || "Invalid upload ID.",
        400
      );
    }

    const { uploadId } = validation.data;

    // 4. Connect to MongoDB.
    await dbConnect();

    // 5. Find the upload record belonging to this admin.
    const uploadRecord = await BookUpload.findOne({
      _id: uploadId,
      adminId: user.id,
    });

    if (!uploadRecord) {
      return errorResponse("Upload record not found.", 404);
    }

    // 6. Check whether the upload has expired.
    if (uploadRecord.expiresAt <= new Date()) {
      return errorResponse(
        "This upload has expired. Please upload the file again.",
        410
      );
    }

    // 7. Handle an already verified upload.
    if (uploadRecord.status === "verified") {
      return NextResponse.json(
        {
          success: true,
          message: "This file has already been verified.",
          upload: {
            uploadId: uploadRecord._id.toString(),
            fileName: uploadRecord.fileName,
            fileSize: uploadRecord.fileSize,
            format: uploadRecord.format,
            status: uploadRecord.status,
          },
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (uploadRecord.status !== "pending") {
      return errorResponse(
        "This upload cannot be verified.",
        409
      );
    }

    // 8. Check the actual file stored in Backblaze.
    await verifyBookUpload({
      fileKey: uploadRecord.fileKey,
      expectedFileSize: uploadRecord.fileSize,
      expectedContentType: uploadRecord.contentType,
    });

    // 9. Atomically change pending to verified.
    const updatedUpload = await BookUpload.findOneAndUpdate(
      {
        _id: uploadRecord._id,
        adminId: user.id,
        status: "pending",
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
  status: "verified",
  verifiedAt: new Date(),
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
},
      },
      {
        new: true,
      }
    );

    if (!updatedUpload) {
      const latestUpload = await BookUpload.findOne({
        _id: uploadRecord._id,
        adminId: user.id,
      });

      if (latestUpload?.status === "verified") {
        return NextResponse.json(
          {
            success: true,
            message: "This file has already been verified.",
            upload: {
              uploadId: latestUpload._id.toString(),
              fileName: latestUpload.fileName,
              fileSize: latestUpload.fileSize,
              format: latestUpload.format,
              status: latestUpload.status,
            },
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }

      return errorResponse(
        "The upload could not be verified. Please try again.",
        409
      );
    }

    // 10. Return successful verification.
    return NextResponse.json(
      {
        success: true,
        message: "Ebook uploaded and verified successfully.",
        upload: {
          uploadId: updatedUpload._id.toString(),
          fileName: updatedUpload.fileName,
          fileSize: updatedUpload.fileSize,
          format: updatedUpload.format,
          status: updatedUpload.status,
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
    console.error("Verify book upload error:", error);

    return errorResponse(
      "Unable to verify the uploaded ebook. Please try again.",
      500
    );
  }
}