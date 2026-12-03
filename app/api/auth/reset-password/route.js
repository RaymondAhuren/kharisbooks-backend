
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { hashPassword } from "@/lib/auth/password";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";

// ==========================================
// VALIDATION
// ==========================================

const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  newPassword: z.string().min(8).max(128),
});

// ==========================================
// HELPERS
// ==========================================

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

// ==========================================
// POST: RESET PASSWORD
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
        { status: 403 }
      );
    }

    // 2. Rate-limit requests by IP address.
    const ipAddress = getClientIp(request);

    const rateLimit = await checkRateLimit(
      "resetPassword",
      ipAddress
    );

    if (!rateLimit.success) {
      return NextResponse.json(
        {
          success: false,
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

    // 3. Read and validate the request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid request body.",
        },
        { status: 400 }
      );
    }

    const validation = resetPasswordSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Please provide a valid reset token and a password of at least 8 characters.",
        },
        { status: 400 }
      );
    }

    const { token, newPassword } = validation.data;

    // 4. bcrypt only uses up to 72 bytes of a password.
    // Reject longer passwords rather than silently truncating them.
    if (Buffer.byteLength(newPassword, "utf8") > 72) {
      return NextResponse.json(
        {
          success: false,
          message: "Password cannot exceed 72 bytes.",
        },
        { status: 400 }
      );
    }

    // 5. Hash the reset token and new password.
    const tokenHash = hashToken(token);
    const passwordHash = await hashPassword(newPassword);

    // 6. Connect to MongoDB.
    await dbConnect();

    const now = new Date();

    // 7. Atomically find the user and update the password.
    // The token can only be used successfully once.
    const user = await User.findOneAndUpdate(
      {
        passwordResetTokenHash: tokenHash,

        // IMPORTANT: Matches your actual User model.
        passwordResetExpires: { $gt: now },

        isActive: true,
        suspendedAt: null,
      },
      {
        $set: {
          passwordHash,
          lastPasswordChangeAt: now,
        },

        // Remove the used reset token.
        $unset: {
          passwordResetTokenHash: 1,
          passwordResetExpires: 1,
        },

        // Invalidate all existing JWT sessions.
        $inc: {
          sessionVersion: 1,
        },
      },
      {
        new: true,
        projection: { _id: 1 },
      }
    ).lean();

    // 8. Invalid, expired, or already-used token.
    if (!user) {
      return NextResponse.json(
        {
          success: false,
          message:
            "This password reset link is invalid or has expired.",
        },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 9. Revoke all active database sessions.
    // sessionVersion already invalidates old JWTs.
    // This also marks their session records as revoked.
    try {
      await Session.updateMany(
        {
          userId: user._id,
          revokedAt: null,
        },
        {
          $set: {
            revokedAt: now,
          },
        }
      );
    } catch (sessionError) {
      // The password has already changed.
      // sessionVersion still protects the account.
      console.error(
        "Session revocation error:",
        sessionError
      );
    }

    // 10. Return success.
    return NextResponse.json(
      {
        success: true,
        message:
          "Your password has been reset successfully. Please log in with your new password.",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

  } catch (error) {
    console.error("Reset password error:", error);

    return NextResponse.json(
      {
        success: false,
        message:
          "Unable to reset your password right now. Please try again later.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
