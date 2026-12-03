
import { NextResponse } from "next/server";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { clearAuthCookie } from "@/lib/auth/cookies";

export const runtime = "nodejs";

export async function POST(request) {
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

    await dbConnect();

    // Increment the global version first.
    // This immediately invalidates all existing JWT sessions.
    await User.updateOne(
      { _id: currentUser.id },
      { $inc: { sessionVersion: 1 } }
    );

    // Mark all device sessions as revoked.
    await Session.updateMany(
      {
        userId: currentUser.id,
        revokedAt: null,
      },
      {
        $set: { revokedAt: new Date() },
      }
    );

    const response = NextResponse.json(
      {
        success: true,
        message: "You have been logged out of all devices.",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

    // Clear the current device's cookie.
    clearAuthCookie(response);

    return response;

  } catch (error) {
    console.error("Logout all error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to log out of all devices. Please try again.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
