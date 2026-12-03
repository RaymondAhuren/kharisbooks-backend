
import { NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { hashPassword } from "@/lib/auth/password";
import { createAuthToken } from "@/lib/auth/token";
import { setAuthCookie } from "@/lib/auth/cookies";
import { sendEmail } from "@/lib/email/sendEmail";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

const VERIFICATION_TOKEN_EXPIRY = 24 * 60 * 60 * 1000;
const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;

// ==========================================
// REGISTRATION VALIDATION
// ==========================================

const registerSchema = z.object({
  name: z
    .string({ error: "Name is required." })
    .trim()
    .min(2, "Name must be at least 2 characters.")
    .max(80, "Name cannot exceed 80 characters."),

  email: z
    .string({ error: "Email is required." })
    .trim()
    .email("Please enter a valid email address.")
    .max(254, "Email cannot exceed 254 characters.")
    .transform((value) => value.toLowerCase()),

  password: z
    .string({ error: "Password is required." })
    .min(8, "Password must be at least 8 characters.")
    .max(72, "Password cannot exceed 72 characters."),
});

// ==========================================
// HELPER FUNCTIONS
// ==========================================

function getValidationErrors(error) {
  const errors = {};

  for (const issue of error.issues) {
    const field = issue.path[0];

    if (field && !errors[field]) {
      errors[field] = issue.message;
    }
  }

  return errors;
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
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

function getDeviceName(userAgent = "") {
  const ua = userAgent.toLowerCase();

  if (ua.includes("postman")) return "Postman";
  if (ua.includes("insomnia")) return "Insomnia";

  let browser = "Unknown browser";

  if (ua.includes("edg/")) browser = "Microsoft Edge";
  else if (ua.includes("chrome/")) browser = "Chrome";
  else if (ua.includes("firefox/")) browser = "Firefox";
  else if (ua.includes("safari/")) browser = "Safari";

  let device = "Unknown device";

  if (ua.includes("windows")) device = "Windows";
  else if (ua.includes("mac os")) device = "Mac";
  else if (ua.includes("android")) device = "Android";
  else if (ua.includes("iphone")) device = "iPhone";
  else if (ua.includes("ipad")) device = "iPad";
  else if (ua.includes("linux")) device = "Linux";

  return `${browser} on ${device}`;
}

function rateLimitResponse(retryAfter) {
  return NextResponse.json(
    {
      success: false,
      message: "Too many registration attempts. Please try again later.",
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

function errorResponse(message, status) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

// ==========================================
// SEND VERIFICATION EMAIL
// ==========================================

async function sendVerificationEmail(user) {
  const appUrl = process.env.APP_URL;

  if (!appUrl) {
    throw new Error("APP_URL is missing.");
  }

  // Generate verification URL.
  const verificationUrl = new URL("/verify-email", appUrl);

  if (
    process.env.NODE_ENV === "production" &&
    verificationUrl.protocol !== "https:"
  ) {
    throw new Error("Production APP_URL must use HTTPS.");
  }

  // Generate a secure random token.
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);

  const expiresAt = new Date(
    Date.now() + VERIFICATION_TOKEN_EXPIRY
  );

  // Save only the hashed token in MongoDB.
  const result = await User.updateOne(
    {
      _id: user._id,
      isEmailVerified: false,
    },
    {
      $set: {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpires: expiresAt,
      },
    }
  );

  if (result.matchedCount !== 1) {
    throw new Error("Unable to create email verification token.");
  }

  verificationUrl.searchParams.set("token", token);

  const safeName = escapeHtml(user.name);

  await sendEmail({
    to: user.email,
    subject: "Verify your KharisBooks email address",

    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: auto; padding: 24px; color: #222;">
        <h2>Welcome to KharisBooks, ${safeName}!</h2>

        <p>
          Thank you for creating an account with KharisBooks.
          Please verify your email address by clicking the button below.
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

        <p>
          If you did not create this account, you can ignore this email.
        </p>

        <p>Thank you,<br/>KharisBooks Team</p>
      </div>
    `,

    text: `
Welcome to KharisBooks, ${user.name}!

Please verify your email address using this link:

${verificationUrl.toString()}

This link expires in 24 hours.

If you did not create this account, you can ignore this email.

KharisBooks Team
    `,
  });
}

// ==========================================
// POST: REGISTER CUSTOMER
// ==========================================

export async function POST(request) {
  let createdUserId = null;
  let createdSessionId = null;

  try {
    // 1. Check request origin.
    const origin = request.headers.get("origin");

    if (origin && origin !== request.nextUrl.origin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 2. Apply IP-based registration rate limit.
    const ip = getClientIp(request);

    const ipLimit = await checkRateLimit(
      "register",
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
      return errorResponse("Invalid request body.", 400);
    }

    // 4. Validate registration details.
    const validation = registerSchema.safeParse(body);

    if (!validation.success) {
      const errors = getValidationErrors(validation.error);

      return NextResponse.json(
        {
          success: false,
          message:
            Object.values(errors)[0] ||
            "Please check your registration details.",
          errors,
        },
        {
          status: 400,
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const { name, email, password } = validation.data;

    // 5. Check bcrypt's 72-byte limit.
    if (Buffer.byteLength(password, "utf8") > 72) {
      return NextResponse.json(
        {
          success: false,
          message: "Password cannot exceed 72 bytes.",
          errors: {
            password: "Password cannot exceed 72 bytes.",
          },
        },
        {
          status: 400,
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // 6. Apply email-based registration rate limit.
    const emailLimit = await checkRateLimit(
      "registerEmail",
      `email:${email}`
    );

    if (!emailLimit.success) {
      return rateLimitResponse(emailLimit.retryAfter);
    }

    // 7. Connect to MongoDB.
    await dbConnect();

    // 8. Check whether email already exists.
    const existingUser = await User.findOne({ email })
      .select("_id")
      .lean();

    if (existingUser) {
      return errorResponse(
        "An account with this email already exists.",
        409
      );
    }

    // 9. Hash password.
    const passwordHash = await hashPassword(password);

    // 10. Create timestamp.
    const now = new Date();

    // 11. Create customer account.
    const user = await User.create({
      name,
      email,
      passwordHash,
      authProvider: "local",
      role: "customer",
      isEmailVerified: false,
      lastLoginAt: now,
    });

    createdUserId = user._id;

    // 12. Create first device session.
    const userAgent =
      request.headers.get("user-agent") || "";

    const expiresAt = new Date(
      now.getTime() + SESSION_DURATION
    );

    const session = await Session.create({
      userId: user._id,
      deviceName: getDeviceName(userAgent),
      userAgent: userAgent.slice(0, 500),
      ipAddress: ip.slice(0, 100),
      lastUsedAt: now,
      expiresAt,
    });

    createdSessionId = session._id;

    // 13. Generate authentication token.
    let token;

    try {
      token = await createAuthToken(
        user,
        session._id.toString()
      );
    } catch (error) {
      // Remove the session if JWT generation fails.
      await Session.deleteOne({
        _id: session._id,
      });

      createdSessionId = null;

      throw error;
    }

    // 14. Send verification email.
    // Email failure should not prevent account creation or login.
    let verificationEmailSent = false;

    try {
      await sendVerificationEmail(user);
      verificationEmailSent = true;
    } catch (emailError) {
      console.error(
        "Registration verification email error:",
        emailError
      );

      // Remove the unusable verification token.
      await User.updateOne(
        { _id: user._id },
        {
          $unset: {
            emailVerificationTokenHash: 1,
            emailVerificationExpires: 1,
          },
        }
      );
    }

    // 15. Prepare response.
    const response = NextResponse.json(
      {
        success: true,
        message: verificationEmailSent
          ? "Your account has been created. Please check your email to verify your address."
          : "Your account has been created, but we could not send the verification email. You can request another one later.",

        verificationEmailSent,

        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role,
          isEmailVerified: false,
        },
      },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

    // 16. Set HTTP-only authentication cookie.
    setAuthCookie(response, token);

    return response;

  } catch (error) {
    // Clean up partially created records when registration fails.
    if (createdSessionId) {
      try {
        await Session.deleteOne({
          _id: createdSessionId,
        });
      } catch (cleanupError) {
        console.error(
          "Registration session cleanup error:",
          cleanupError
        );
      }
    }

    if (createdUserId) {
      try {
        await User.deleteOne({
          _id: createdUserId,
        });
      } catch (cleanupError) {
        console.error(
          "Registration user cleanup error:",
          cleanupError
        );
      }
    }

    // Handle duplicate email errors.
    if (error.code === 11000) {
      return errorResponse(
        "An account with this email already exists.",
        409
      );
    }

    console.error("Registration error:", error);

    return errorResponse(
      "Something went wrong. Please try again later.",
      500
    );
  }
}
