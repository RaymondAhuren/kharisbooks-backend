
import { NextResponse } from "next/server";

import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import {
  comparePassword,
  hashPassword,
} from "@/lib/auth/password";

import { clearAuthCookie } from "@/lib/auth/cookies";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

// ==========================================
// VALIDATION
// ==========================================

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z.string().min(8).max(128),
});

// ==========================================
// POST: CHANGE PASSWORD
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

    // 2. Rate-limit by IP address.
    const ipAddress = getClientIp(request);

    const ipLimit = await checkRateLimit(
      "changePassword",
      `ip:${ipAddress}`
    );

    if (!ipLimit.success) {
      return NextResponse.json(
        {
          success: false,
          message: "Too many attempts. Please try again later.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(ipLimit.retryAfter),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // 3. Confirm the user is logged in.
    const currentUser = await getCurrentUser();

    if (!currentUser) {
      return NextResponse.json(
        {
          success: false,
          message: "Please log in to change your password.",
        },
        { status: 401 }
      );
    }

    // 4. Rate-limit by user account.
    const userLimit = await checkRateLimit(
      "changePassword",
      `user:${currentUser.id}`
    );

    if (!userLimit.success) {
      return NextResponse.json(
        {
          success: false,
          message: "Too many attempts. Please try again later.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(userLimit.retryAfter),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // 5. Read request body.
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

    // 6. Validate passwords.
    const validation = changePasswordSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Please provide your current password and a new password of at least 8 characters.",
        },
        { status: 400 }
      );
    }

    const { currentPassword, newPassword } = validation.data;

    // 7. Check bcrypt's 72-byte password limit.
    if (Buffer.byteLength(newPassword, "utf8") > 72) {
      return NextResponse.json(
        {
          success: false,
          message: "New password cannot exceed 72 bytes.",
        },
        { status: 400 }
      );
    }

    // 8. Connect to MongoDB.
    await dbConnect();

    // 9. Find the current user and retrieve their password hash.
    // passwordHash is select:false in your User model.
    const user = await User.findOne({
      _id: currentUser.id,
      isActive: true,
      suspendedAt: null,
    }).select("+passwordHash");

    if (!user) {
      return NextResponse.json(
        {
          success: false,
          message: "Your account could not be found.",
        },
        { status: 404 }
      );
    }

    // 10. Ensure the account has a local password.
    // Google-only accounts need a separate set-password flow.
    if (
      !user.passwordHash ||
      !["local", "both"].includes(user.authProvider)
    ) {
      return NextResponse.json(
        {
          success: false,
          message:
            "This account does not have a password. Please use your Google sign-in method.",
        },
        { status: 400 }
      );
    }

    // 11. Verify the current password.
    const passwordMatches = await comparePassword(
      currentPassword,
      user.passwordHash
    );

    if (!passwordMatches) {
      return NextResponse.json(
        {
          success: false,
          message: "Your current password is incorrect.",
        },
        { status: 400 }
      );
    }

    // 12. Prevent using the same password again.
    const samePassword = await comparePassword(
      newPassword,
      user.passwordHash
    );

    if (samePassword) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Your new password must be different from your current password.",
        },
        { status: 400 }
      );
    }

    // 13. Hash the new password.
    const newPasswordHash = await hashPassword(newPassword);

    const now = new Date();

    // 14. Update the password and invalidate existing JWT sessions.
    // Matching the old hash prevents a concurrent password change
    // from silently overwriting another password update.
    const updateResult = await User.updateOne(
      {
        _id: user._id,
        passwordHash: user.passwordHash,
        isActive: true,
        suspendedAt: null,
      },
      {
        $set: {
          passwordHash: newPasswordHash,
          lastPasswordChangeAt: now,
        },
        $inc: {
          sessionVersion: 1,
        },
      }
    );

    if (updateResult.modifiedCount !== 1) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Your password could not be changed. Please try again.",
        },
        { status: 409 }
      );
    }

    // 15. Revoke all active database sessions.
    // This includes the current device and all other devices.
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
      // sessionVersion has already been increased.
      // Old JWTs will still be rejected by getCurrentUser().
      console.error(
        "Session revocation error after password change:",
        sessionError
      );
    }

    // 16. Clear the current device's authentication cookie.
    const response = NextResponse.json(
      {
        success: true,
        message:
          "Your password has been changed successfully. Please log in again with your new password.",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

    return clearAuthCookie(response);

  } catch (error) {
    console.error("Change password error:", error);

    return NextResponse.json(
      {
        success: false,
        message:
          "Unable to change your password right now. Please try again later.",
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
