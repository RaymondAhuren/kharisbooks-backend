
import { NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import { sendEmail } from "@/lib/email/sendEmail";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

// Keep this consistent with forgot-password.
const RESET_TOKEN_EXPIRY = 15 * 60 * 1000;

// ==========================================
// VALIDATION
// ==========================================

const resendSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(254, "Email cannot exceed 254 characters.")
    .transform((value) => value.toLowerCase()),
});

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

// Same response for existing and non-existing accounts.
function genericResponse() {
  return NextResponse.json(
    {
      success: true,
      message:
        "If an eligible account exists, a password reset email will be sent.",
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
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
// POST: RESEND PASSWORD RESET EMAIL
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

    // 2. Rate limit by IP address.
    const ip = getClientIp(request);

    const ipLimit = await checkRateLimit(
      "resendPasswordReset",
      `ip:${ip}`
    );

    if (!ipLimit.success) {
      return rateLimitResponse(ipLimit.retryAfter);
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
        { status: 400 }
      );
    }

    // 4. Validate email.
    const validation = resendSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message:
            validation.error.issues[0]?.message ||
            "Please enter a valid email address.",
        },
        { status: 400 }
      );
    }

    const { email } = validation.data;

    // 5. Rate limit by email before looking up the account.
    const emailLimit = await checkRateLimit(
      "resendPasswordReset",
      `email:${email}`
    );

    if (!emailLimit.success) {
      // Avoid revealing whether the account exists.
      return genericResponse();
    }

    // 6. Validate APP_URL before saving a token.
    const appUrl = process.env.APP_URL;

    if (!appUrl) {
      throw new Error("APP_URL is missing.");
    }

    const resetUrl = new URL("/reset-password", appUrl);

    // 7. Connect to MongoDB.
    await dbConnect();

    // 8. Find an eligible local account.
    // Google-only accounts cannot reset a local password.
    const user = await User.findOne({
      email,
      authProvider: { $in: ["local", "both"] },
      isActive: true,
      suspendedAt: null,
    }).select("_id name email");

    // Do not reveal whether an account exists.
    if (!user) {
      return genericResponse();
    }

    // 9. Generate a secure reset token.
    const token = randomBytes(32).toString("hex");
    const tokenHash = hashToken(token);

    const expiresAt = new Date(
      Date.now() + RESET_TOKEN_EXPIRY
    );

    resetUrl.searchParams.set("token", token);

    // 10. Save the hashed token and expiry.
    const updateResult = await User.updateOne(
      {
        _id: user._id,
        isActive: true,
        suspendedAt: null,
      },
      {
        $set: {
          passwordResetTokenHash: tokenHash,
          passwordResetExpires: expiresAt,
        },
      }
    );

    // Do not send an email if the account was not updated.
    if (updateResult.matchedCount !== 1) {
      return genericResponse();
    }

    // 11. Send reset email.
    try {
      const safeName = escapeHtml(user.name || "there");

      await sendEmail({
        to: user.email,
        subject: "Reset your KharisBooks password",

        html: `
          <div style="
            font-family: Arial, sans-serif;
            max-width: 560px;
            margin: auto;
            padding: 24px;
            color: #222;
          ">
            <h2>Hello ${safeName}!</h2>

            <p>
              You requested another password reset link
              for your KharisBooks account.
            </p>

            <p style="margin: 30px 0;">
              <a
                href="${resetUrl.toString()}"
                style="
                  background: #2a8818;
                  color: white;
                  padding: 13px 22px;
                  text-decoration: none;
                  border-radius: 6px;
                  display: inline-block;
                "
              >
                Reset Password
              </a>
            </p>

            <p>This link expires in 15 minutes.</p>

            <p>
              If you did not request this email,
              you can safely ignore it.
            </p>

            <p>Regards,<br />KharisBooks Team</p>
          </div>
        `,

        text: `
Hello ${user.name || "there"}!

Use this link to reset your KharisBooks password:

${resetUrl.toString()}

This link expires in 15 minutes.

If you did not request this email, you can ignore it.

Regards,
KharisBooks Team
        `,
      });
    } catch (emailError) {
      // Remove only the token created by this request.
      await User.updateOne(
        {
          _id: user._id,
          passwordResetTokenHash: tokenHash,
        },
        {
          $unset: {
            passwordResetTokenHash: 1,
            passwordResetExpires: 1,
          },
        }
      );

      throw emailError;
    }

    // 12. Return generic response.
    return genericResponse();

  } catch (error) {
    console.error("Resend password reset error:", error);

    return NextResponse.json(
      {
        success: false,
        message:
          "Unable to process your request. Please try again later.",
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
