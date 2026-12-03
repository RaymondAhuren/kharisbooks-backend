
import { NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

// ==========================================
// VALIDATION
// ==========================================

const verifyEmailSchema = z.object({
  token: z
    .string({ error: "Verification token is required." })
    .regex(
      /^[a-f0-9]{64}$/i,
      "Invalid verification token."
    ),
});

// ==========================================
// HELPER FUNCTIONS
// ==========================================

function hashToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function rateLimitResponse(retryAfter) {
  return NextResponse.json(
    {
      success: false,
      message: "Too many verification attempts. Please try again later.",
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfter),
        "Cache-Control": "no-store",
      },
    }
  );
}

// ==========================================
// POST: VERIFY EMAIL
// ==========================================

export async function POST(request) {
  try {
    // 1. Check request origin.
    const origin = request.headers.get("origin");

    if (origin && origin !== request.nextUrl.origin) {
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

    // 2. Rate limit verification attempts.
    const ip = getClientIp(request);

    const rateLimit = await checkRateLimit(
      "verifyEmail",
      `ip:${ip}`
    );

    if (!rateLimit.success) {
      return rateLimitResponse(rateLimit.retryAfter);
    }

    // 3. Read request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid request body.",
        },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 4. Validate token format.
    const validation = verifyEmailSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid verification token.",
        },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    const { token } = validation.data;

    // 5. Hash the token.
    const tokenHash = hashToken(token);

    // 6. Connect to MongoDB.
    await dbConnect();

    // 7. Verify token and update account atomically.
    // The token must exist, be unused and not be expired.
    const user = await User.findOneAndUpdate(
      {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpires: { $gt: new Date() },
        isEmailVerified: false,
      },
      {
        $set: {
          isEmailVerified: true,
        },
        $unset: {
          emailVerificationTokenHash: 1,
          emailVerificationExpires: 1,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    ).select("_id name email isEmailVerified");

    // 8. Handle invalid, expired or previously used tokens.
    if (!user) {
      return NextResponse.json(
        {
          success: false,
          message:
            "This verification link is invalid, expired, or has already been used. Please request a new verification email.",
        },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 9. Return success.
    return NextResponse.json(
      {
        success: true,
        message: "Your email address has been verified successfully.",
        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          isEmailVerified: user.isEmailVerified,
        },
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

  } catch (error) {
    console.error("Email verification error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Something went wrong. Please try again later.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
