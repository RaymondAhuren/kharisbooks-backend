
import { NextResponse } from "next/server";
import { z } from "zod";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { comparePassword } from "@/lib/auth/password";
import { createAuthToken } from "@/lib/auth/token";
import { setAuthCookie } from "@/lib/auth/cookies";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;

// ==========================================
// LOGIN VALIDATION
// ==========================================

const loginSchema = z.object({
  email: z
    .string({ error: "Email is required." })
    .trim()
    .min(1, "Email is required.")
    .email("Please enter a valid email address.")
    .max(254, "Email cannot exceed 254 characters.")
    .transform((value) => value.toLowerCase()),

  password: z
    .string({ error: "Password is required." })
    .min(1, "Password is required.")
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

function errorResponse(message, status) {
  return NextResponse.json(
    {
      success: false,
      message,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}

function rateLimitResponse(retryAfter) {
  return NextResponse.json(
    {
      success: false,
      message: "Too many login attempts. Please try again later.",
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
// DEVICE NAME
// ==========================================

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

// ==========================================
// POST: LOGIN CUSTOMER
// ==========================================

export async function POST(request) {
  let createdSessionId = null;

  try {
    // 1. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse("Invalid request origin.", 403);
    }

    // 2. IP-based rate limiting.
    const ip = getClientIp(request);

    const ipLimit = await checkRateLimit(
      "login",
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

    // 4. Validate login details.
    const validation = loginSchema.safeParse(body);

    if (!validation.success) {
      const errors = getValidationErrors(validation.error);

      return NextResponse.json(
        {
          success: false,
          message:
            Object.values(errors)[0] ||
            "Please check your login details.",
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

    const { email, password } = validation.data;

    // 5. Check bcrypt's 72-byte limit.
    if (Buffer.byteLength(password, "utf8") > 72) {
      return errorResponse(
        "Invalid email or password.",
        401
      );
    }

    // 6. Email-based rate limiting.
    const emailLimit = await checkRateLimit(
      "login",
      `email:${email}`
    );

    if (!emailLimit.success) {
      return rateLimitResponse(emailLimit.retryAfter);
    }

    // 7. Connect to MongoDB.
    await dbConnect();

    // 8. Find user and retrieve password hash.
    const user = await User.findOne({ email })
      .select("+passwordHash +sessionVersion");

    if (!user || !user.passwordHash) {
      return errorResponse(
        "Invalid email or password.",
        401
      );
    }

    // 9. Check account status.
    if (!user.isActive || user.suspendedAt) {
      return errorResponse(
        "Invalid email or password.",
        401
      );
    }

    // 10. Verify password.
    const passwordMatches = await comparePassword(
      password,
      user.passwordHash
    );

    if (!passwordMatches) {
      return errorResponse(
        "Invalid email or password.",
        401
      );
    }

    // 11. Recheck account status and update last login.
    // Use findOneAndUpdate instead of saving a partially
    // selected Mongoose document.
    const now = new Date();

    const activeUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        isActive: true,
        suspendedAt: null,
      },
      {
        $set: {
          lastLoginAt: now,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    ).select("+sessionVersion");

    if (!activeUser) {
      return errorResponse(
        "Invalid email or password.",
        401
      );
    }

    // 12. Create a new independent device session.
    const expiresAt = new Date(
      now.getTime() + SESSION_DURATION
    );

    const userAgent =
      request.headers.get("user-agent") || "";

    const session = await Session.create({
      userId: activeUser._id,
      deviceName: getDeviceName(userAgent),
      userAgent: userAgent.slice(0, 500),
      ipAddress: ip.slice(0, 100),
      lastUsedAt: now,
      expiresAt,
    });

    createdSessionId = session._id;

    // 13. Create JWT using this session's ID.
    let token;

    try {
      token = await createAuthToken(
        activeUser,
        session._id.toString()
      );
    } catch (error) {
      // Remove the session if JWT creation fails.
      await Session.deleteOne({
        _id: session._id,
      });

      createdSessionId = null;

      throw error;
    }

    // 14. Prepare response.
    const response = NextResponse.json(
      {
        success: true,
        message: "Login successful.",
        user: {
          id: activeUser._id.toString(),
          name: activeUser.name,
          email: activeUser.email,
          role: activeUser.role,
          isEmailVerified: activeUser.isEmailVerified,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

    // 15. Set this device's authentication cookie.
    setAuthCookie(response, token);

    return response;

  } catch (error) {
    // Clean up session if a later operation fails.
    if (createdSessionId) {
      try {
        await Session.deleteOne({
          _id: createdSessionId,
        });
      } catch (cleanupError) {
        console.error(
          "Login session cleanup error:",
          cleanupError
        );
      }
    }

    console.error("Login error:", error);

    return errorResponse(
      "Something went wrong. Please try again later.",
      500
    );
  }
}
