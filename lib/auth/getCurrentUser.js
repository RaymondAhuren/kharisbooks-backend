
import "server-only";

import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Session from "@/models/Session";

import { getAuthCookie } from "@/lib/auth/cookies";
import { verifyAuthToken } from "@/lib/auth/token";

export async function getCurrentUser() {
  try {
    // 1. Get the authentication cookie.
    const token = await getAuthCookie();

    if (!token) return null;

    // 2. Verify the JWT.
    const payload = await verifyAuthToken(token);

    if (!payload) return null;

    // 3. Validate token identifiers and session version.
    if (
      !mongoose.isValidObjectId(payload.sub) ||
      !mongoose.isValidObjectId(payload.sid) ||
      !Number.isSafeInteger(payload.sessionVersion) ||
      payload.sessionVersion < 0
    ) {
      return null;
    }

    // 4. Connect to MongoDB.
    await dbConnect();

    // 5. Find the user.
    const user = await User.findById(payload.sub)
      .select(
        "name email role isEmailVerified isActive suspendedAt +sessionVersion"
      )
      .lean();

    if (!user) return null;

    // 6. Check account status.
    if (!user.isActive || user.suspendedAt) {
      return null;
    }

    // 7. Check global session version.
    if (user.sessionVersion !== payload.sessionVersion) {
      return null;
    }

    // 8. Validate the individual device session.
    const session = await Session.findOne({
      _id: payload.sid,
      userId: user._id,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    })
      .select("_id deviceName")
      .lean();

    if (!session) return null;

    // 9. Return safe user information.
    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
      sessionId: session._id.toString(),
    };
  } catch (error) {
    console.error("getCurrentUser error:", error);
    throw error;
  }
}
