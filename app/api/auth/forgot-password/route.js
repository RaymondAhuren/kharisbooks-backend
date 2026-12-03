
import { NextResponse } from "next/server";
import { randomBytes, createHash } from "crypto";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import { sendEmail } from "@/lib/email/sendEmail";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const emailSchema = z.object({
  email: z.string().trim().email().max(254),
});

const RESET_TOKEN_EXPIRY = 15 * 60 * 1000;

// Hash the token before storing it in MongoDB.
function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

// Escape user-provided text before inserting it into HTML.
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

// Always return the same response to avoid revealing
// whether an email address has a KharisBooks account.
const genericResponse = {
  success: true,
  message:
    "If an account with that email exists, password reset instructions will be sent.",
};

export async function POST(request) {
  try {
    // 1. Rate-limit by IP address.
    const ipAddress = getClientIp(request);

    const ipLimit = await checkRateLimit("forgotPassword", ipAddress);

    if (!ipLimit.success) {
      return NextResponse.json(
        {
          success: false,
          message: "Too many requests. Please try again later.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(ipLimit.retryAfter),
          },
        }
      );
    }

    // 2. Read and validate request body.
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

    const validation = emailSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: "Please provide a valid email address.",
        },
        { status: 400 }
      );
    }

    const email = validation.data.email.toLowerCase();

    // 3. Rate-limit by email address.
    // Hash the email so the raw address is not used as the Redis key.
    const emailKey = hashToken(email);

    const emailLimit = await checkRateLimit(
      "forgotPasswordEmail",
      emailKey
    );

    if (!emailLimit.success) {
      // Keep the response identical to avoid revealing account information.
      return NextResponse.json(genericResponse);
    }

    // 4. Validate the application URL before saving a token.
    const appUrl = process.env.APP_URL;

    if (!appUrl) {
      throw new Error("APP_URL is missing from environment variables.");
    }

    const resetUrl = new URL("/reset-password", appUrl);

    // 5. Connect to the database.
    await dbConnect();

    // 6. Find an account with a password.
    const user = await User.findOne({ email }).select("+passwordHash");

    // Do not reveal whether an account exists.
    if (
      !user ||
      !user.passwordHash ||
      !user.isActive ||
      user.suspendedAt
    ) {
      return NextResponse.json(genericResponse);
    }

    // 7. Generate a secure reset token.
    const resetToken = randomBytes(32).toString("hex");

    // Store only the hash in MongoDB.
    const resetTokenHash = hashToken(resetToken);

    const expiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY);

    // Add the raw token to the reset URL.
    resetUrl.searchParams.set("token", resetToken);

    // 8. Save the hashed token and expiry.
    // IMPORTANT: This field name matches your User model.
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordResetTokenHash: resetTokenHash,
          passwordResetExpires: expiresAt,
        },
      }
    );

    // 9. Escape the user's name before inserting it into HTML.
    const safeName = escapeHtml(user.name || "there");

    // 10. Send the password reset email.
    try {
      await sendEmail({
        to: user.email,
        subject: "Reset your KharisBooks password",

        html: `
          <div style="
            font-family: Arial, sans-serif;
            max-width: 600px;
            margin: auto;
            padding: 24px;
            color: #333;
          ">
            <h2>Reset your password</h2>

            <p>Hello ${safeName},</p>

            <p>
              We received a request to reset your KharisBooks password.
              Click the button below to create a new password.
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
              If you did not request a password reset,
              you can safely ignore this email.
            </p>

            <p>Regards,<br />KharisBooks Team</p>
          </div>
        `,

        text: `
Reset your KharisBooks password.

Hello ${user.name || "there"},

Open this link to create a new password:
${resetUrl.toString()}

This link expires in 15 minutes.

If you did not request this, ignore this email.

Regards,
KharisBooks Team
        `,
      });
    } catch (emailError) {
      // Remove the reset token if email delivery fails.
      await User.updateOne(
        {
          _id: user._id,
          passwordResetTokenHash: resetTokenHash,
        },
        {
          $unset: {
            passwordResetTokenHash: 1,
            passwordResetExpires: 1,
          },
        }
      );

      console.error("Password reset email failed:", emailError);

      return NextResponse.json(genericResponse);
    }

    // 11. Return the same response whether the account exists or not.
    return NextResponse.json(genericResponse);
  } catch (error) {
    console.error("Forgot password error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to process your request right now.",
      },
      { status: 500 }
    );
  }
}
