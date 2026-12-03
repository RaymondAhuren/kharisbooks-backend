
import { NextResponse } from "next/server";
import { OAuth2Client } from "google-auth-library";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { createAuthToken } from "@/lib/auth/token";
import { setAuthCookie } from "@/lib/auth/cookies";

import {
  checkRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID
);

const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;

// ==========================================
// HELPER FUNCTIONS
// ==========================================

function errorResponse(message, status = 400) {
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
// POST: GOOGLE LOGIN
// ==========================================

export async function POST(request) {
  let createdSessionId = null;

  try {
    // 1. Check Google configuration.
    if (!process.env.GOOGLE_CLIENT_ID) {
      console.error("GOOGLE_CLIENT_ID is missing.");

      return errorResponse(
        "Google login is not configured.",
        500
      );
    }

    // 2. Check request origin.
    const origin = request.headers.get("origin");
    const requestOrigin = new URL(request.url).origin;

    if (origin && origin !== requestOrigin) {
      return errorResponse(
        "Invalid request origin.",
        403
      );
    }

    // 3. Apply IP-based rate limiting.
    const ipAddress = getClientIp(request);

    const rateLimit = await checkRateLimit(
      "googleLogin",
      `ip:${ipAddress}`
    );

    if (!rateLimit.success) {
      return rateLimitResponse(rateLimit.retryAfter);
    }

    // 4. Read request body.
    let body;

    try {
      body = await request.json();
    } catch {
      return errorResponse(
        "Invalid request body.",
        400
      );
    }

    // 5. Validate Google credential.
    const credential = body?.credential;

    if (
      typeof credential !== "string" ||
      credential.length < 20 ||
      credential.length > 10000
    ) {
      return errorResponse(
        "A valid Google credential is required.",
        400
      );
    }

    // 6. Verify Google ID token.
    let payload;

    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      });

      payload = ticket.getPayload();
    } catch (googleError) {
      console.error(
        "Google token verification failed:",
        googleError.message
      );

      return errorResponse(
        "Your Google login session is invalid. Please try again.",
        401
      );
    }

    // 7. Validate verified Google account information.
    if (
      !payload ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.email !== "string" ||
      payload.email_verified !== true
    ) {
      return errorResponse(
        "Google account verification failed.",
        401
      );
    }

    const googleId = payload.sub;
    const email = payload.email.trim().toLowerCase();

    const name = (
      payload.name || email.split("@")[0]
    )
      .trim()
      .slice(0, 80);

    if (!name || !email) {
      return errorResponse(
        "Unable to retrieve your Google account details.",
        401
      );
    }

    // 8. Connect to MongoDB.
    await dbConnect();

    // 9. Find existing Google account.
    let user = await User.findOne({ googleId });

    if (!user) {
      // 10. Check whether another account uses this email.
      const existingEmailUser = await User.findOne({
        email,
      }).select("_id");

      if (existingEmailUser) {
        // Never automatically link accounts.
        return errorResponse(
          "An account already exists with this email. Please log in using your existing method and connect Google from your account settings.",
          409
        );
      }

      // 11. Create a new Google account.
      try {
        user = await User.create({
          name,
          email,
          googleId,
          authProvider: "google",
          role: "customer",
          isEmailVerified: true,
          lastLoginAt: new Date(),
        });
      } catch (error) {
        // Handle simultaneous registration requests.
        if (error.code === 11000) {
          // Another request may have created this Google account.
          user = await User.findOne({ googleId });

          if (!user) {
            return errorResponse(
              "An account already exists with this email. Please use your existing login method.",
              409
            );
          }
        } else {
          throw error;
        }
      }
    }

    // 12. Reload account and retrieve sessionVersion.
    // sessionVersion is select:false in your User model.
    user = await User.findById(user._id)
      .select("+sessionVersion");

    if (!user) {
      return errorResponse(
        "Unable to complete Google login.",
        500
      );
    }

    // 13. Check account status for every login path.
    if (!user.isActive || user.suspendedAt) {
      return errorResponse(
        "This account is currently unavailable.",
        403
      );
    }

    // 14. Update last login time.
    user.lastLoginAt = new Date();

    await user.save();

    // 15. Create a new independent device session.
    const now = new Date();

    const userAgent =
      request.headers.get("user-agent") || "";

    const expiresAt = new Date(
      now.getTime() + SESSION_DURATION
    );

    const session = await Session.create({
      userId: user._id,
      deviceName: getDeviceName(userAgent),
      userAgent: userAgent.slice(0, 500),
      ipAddress: ipAddress.slice(0, 100),
      lastUsedAt: now,
      expiresAt,
    });

    createdSessionId = session._id;

    // 16. Create KharisBooks JWT.
    let token;

    try {
      token = await createAuthToken(
        user,
        session._id.toString()
      );
    } catch (error) {
      await Session.deleteOne({
        _id: session._id,
      });

      createdSessionId = null;

      throw error;
    }

    // 17. Prepare response.
    const response = NextResponse.json(
      {
        success: true,
        message: "Google login successful.",

        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role,
          isEmailVerified: user.isEmailVerified,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

    // 18. Set HTTP-only authentication cookie.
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
          "Google login session cleanup error:",
          cleanupError
        );
      }
    }

    console.error(
      "Google authentication error:",
      error
    );

    return errorResponse(
      "Unable to sign in with Google. Please try again.",
      500
    );
  }
}
