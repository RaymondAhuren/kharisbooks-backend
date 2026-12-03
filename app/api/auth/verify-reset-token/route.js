
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";

// ==========================================
// HELPERS
// ==========================================

function hashToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function invalidTokenResponse() {
  return NextResponse.json(
    {
      success: true,
      valid: false,
      message: "This password reset link is invalid or has expired.",
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

// ==========================================
// POST: VERIFY PASSWORD RESET TOKEN
// ==========================================

export async function POST(request) {
  try {
    // 1. Check request origin.
    const origin = request.headers.get("origin");

    if (origin && origin !== request.nextUrl.origin) {
      return NextResponse.json(
        {
          success: false,
          valid: false,
          message: "Invalid request origin.",
        },
        {
          status: 403,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 2. Rate-limit requests by IP address.
    const ipAddress = getClientIp(request);

    const rateLimit = await checkRateLimit(
      "verifyResetToken",
      ipAddress
    );

    if (!rateLimit.success) {
      return NextResponse.json(
        {
          success: false,
          valid: false,
          message: "Too many attempts. Please try again later.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfter),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // 3. Read request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          valid: false,
          message: "Invalid request body.",
        },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 4. Validate token format.
    const token = body?.token;

    if (
      typeof token !== "string" ||
      !/^[a-f0-9]{64}$/i.test(token)
    ) {
      return invalidTokenResponse();
    }

    // 5. Hash the received token.
    const tokenHash = hashToken(token);

    // 6. Connect to MongoDB.
    await dbConnect();

    // 7. Find an account with a valid, unexpired reset token.
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,

      // IMPORTANT: Matches your actual User model.
      passwordResetExpires: {
        $gt: new Date(),
      },

      isActive: true,
      suspendedAt: null,
    })
      .select("_id")
      .lean();

    // 8. Invalid, expired, or already-used token.
    if (!user) {
      return invalidTokenResponse();
    }

    // 9. Token is valid.
    return NextResponse.json(
      {
        success: true,
        valid: true,
        message: "Password reset link is valid.",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

  } catch (error) {
    console.error("Verify reset token error:", error);

    return NextResponse.json(
      {
        success: false,
        valid: false,
        message: "Unable to verify the reset link right now.",
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
