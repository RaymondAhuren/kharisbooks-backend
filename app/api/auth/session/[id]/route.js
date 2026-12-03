
import { NextResponse } from "next/server";
import mongoose from "mongoose";

import dbConnect from "@/lib/dbConnect";
import Session from "@/models/Session";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { clearAuthCookie } from "@/lib/auth/cookies";

export const runtime = "nodejs";

export async function DELETE(request, { params }) {
  try {
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return NextResponse.json(
        { success: false, message: "Invalid request origin." },
        { status: 403 }
      );
    }

    const currentUser = await getCurrentUser();

    if (!currentUser) {
      return NextResponse.json(
        {
          success: false,
          message: "Authentication required.",
        },
        { status: 401 }
      );
    }

    const { id } = await params;

    if (!mongoose.isValidObjectId(id)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid device session ID.",
        },
        { status: 400 }
      );
    }

    await dbConnect();

    const result = await Session.updateOne(
      {
        _id: id,
        userId: currentUser.id,
        revokedAt: null,
      },
      {
        $set: { revokedAt: new Date() },
      }
    );

    if (result.modifiedCount === 0) {
      return NextResponse.json(
        {
          success: false,
          message: "Device session not found or already removed.",
        },
        { status: 404 }
      );
    }

    const isCurrentSession = id === currentUser.sessionId;

    const response = NextResponse.json(
      {
        success: true,
        message: isCurrentSession
          ? "This device has been logged out."
          : "Device removed successfully.",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

    // If the customer removes the device they are currently using,
    // clear its authentication cookie too.
    if (isCurrentSession) {
      clearAuthCookie(response);
    }

    return response;

  } catch (error) {
    console.error("Remove device error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to remove this device.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
