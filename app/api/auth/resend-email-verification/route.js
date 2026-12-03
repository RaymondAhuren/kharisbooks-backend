
import { NextResponse } from "next/server";
import { randomBytes, createHash } from "node:crypto";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { sendEmail } from "@/lib/email/sendEmail";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

const TOKEN_EXPIRY = 24 * 60 * 60 * 1000;

// ==========================================
// HELPERS
// ==========================================

function hashToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character];
  });
}

function rateLimitResponse(retryAfter) {
  return NextResponse.json(
    {
      success: false,
      message: "Too many requests. Please try again later.",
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
// POST: RESEND VERIFICATION EMAIL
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

    // 2. Require authentication.
    const currentUser = await getCurrentUser();

    if (!currentUser) {
      return NextResponse.json(
        {
          success: false,
          message: "Please log in to continue.",
        },
        {
          status: 401,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 3. Connect to MongoDB.
    await dbConnect();

    // 4. Get the latest user information.
    const user = await User.findById(currentUser.id)
      .select("name email isEmailVerified isActive suspendedAt");

    if (!user || !user.isActive || user.suspendedAt) {
      return NextResponse.json(
        {
          success: false,
          message: "Your account is not available.",
        },
        { status: 403 }
      );
    }

    // 5. Check whether email is already verified.
    if (user.isEmailVerified) {
      return NextResponse.json(
        {
          success: true,
          alreadyVerified: true,
          message: "Your email address is already verified.",
        },
        {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 6. Apply rate limits by IP and user.
    const ip = getClientIp(request);

    const ipLimit = await checkRateLimit(
      "resendVerification",
      `ip:${ip}`
    );

    if (!ipLimit.success) {
      return rateLimitResponse(ipLimit.retryAfter);
    }

    const userLimit = await checkRateLimit(
      "resendVerification",
      `user:${user._id.toString()}`
    );

    if (!userLimit.success) {
      return rateLimitResponse(userLimit.retryAfter);
    }

    // 7. Generate a new secure token.
    const token = randomBytes(32).toString("hex");
    const tokenHash = hashToken(token);

    const expiresAt = new Date(
      Date.now() + TOKEN_EXPIRY
    );

    // 8. Save the hashed token.
    const updateResult = await User.updateOne(
      {
        _id: user._id,
        isEmailVerified: false,
        isActive: true,
        suspendedAt: null,
      },
      {
        $set: {
          emailVerificationTokenHash: tokenHash,
          emailVerificationExpires: expiresAt,
        },
      }
    );

    if (updateResult.modifiedCount !== 1) {
      return NextResponse.json(
        {
          success: false,
          message: "Unable to process your request. Please try again.",
        },
        {
          status: 409,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    // 9. Build verification URL.
    const appUrl = process.env.APP_URL;

    if (!appUrl) {
      throw new Error("APP_URL is missing.");
    }

    const verificationUrl = new URL(
      "/verify-email",
      appUrl
    );

    verificationUrl.searchParams.set("token", token);

    // 10. Send verification email.
    try {
      const safeName = escapeHtml(user.name);

      await sendEmail({
        to: user.email,
        subject: "Verify your KharisBooks email address",

        html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; margin: auto; padding: 24px; color: #222;">
            <h2>Hello ${safeName}!</h2>

            <p>
              You requested a new verification link
              for your KharisBooks account.
            </p>

            <p style="margin: 30px 0;">
              <a
                href="${verificationUrl.toString()}"
                style="background: #2563eb; color: white; padding: 13px 22px; text-decoration: none; border-radius: 6px; display: inline-block;"
              >
                Verify Email Address
              </a>
            </p>

            <p>This link expires in 24 hours.</p>

            <p>If you did not request this email, you can ignore it.</p>

            <p>KharisBooks Team</p>
          </div>
        `,

        text: `
Hello ${user.name}!

Use this link to verify your KharisBooks email address:

${verificationUrl.toString()}

This link expires in 24 hours.

If you did not request this email, you can ignore it.

KharisBooks Team
        `,
      });

    } catch (emailError) {
      // Remove the token if email delivery fails.
      await User.updateOne(
        {
          _id: user._id,
          emailVerificationTokenHash: tokenHash,
        },
        {
          $unset: {
            emailVerificationTokenHash: 1,
            emailVerificationExpires: 1,
          },
        }
      );

      throw emailError;
    }

    // 11. Return success.
    return NextResponse.json(
      {
        success: true,
        message: "A new verification email has been sent.",
        expiresIn: "24 hours",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

  } catch (error) {
    console.error("Resend verification error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to send verification email. Please try again later.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
