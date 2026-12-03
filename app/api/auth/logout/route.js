
import { NextResponse } from "next/server";

import dbConnect from "@/lib/dbConnect";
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

    if (currentUser) {
      await dbConnect();

      // Revoke only the current device session.
      await Session.updateOne(
        {
          _id: currentUser.sessionId,
          userId: currentUser.id,
          revokedAt: null,
        },
        {
          $set: { revokedAt: new Date() },
        }
      );
    }

    const response = NextResponse.json(
      {
        success: true,
        message: "Logged out successfully.",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

    // Clear this browser's cookie.
    clearAuthCookie(response);

    return response;

  } catch (error) {
    console.error("Logout error:", error);

    // Do not pretend server-side logout succeeded.
    const response = NextResponse.json(
      {
        success: false,
        message: "Unable to confirm logout. Please try again.",
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      }
    );

    clearAuthCookie(response);

    return response;
  }
}
