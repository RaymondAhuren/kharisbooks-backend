
import { NextResponse } from "next/server";

import dbConnect from "@/lib/dbConnect";
import Session from "@/models/Session";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";

export const runtime = "nodejs";

export async function GET() {
  try {
    const currentUser = await getCurrentUser();

    if (!currentUser) {
      return NextResponse.json(
        {
          success: false,
          message: "Authentication required.",
        },
        { status: 401 }
      );
    }

    await dbConnect();

    const sessions = await Session.find({
      userId: currentUser.id,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    })
      .select(
        "deviceName createdAt lastUsedAt expiresAt"
      )
      .sort({ lastUsedAt: -1 })
      .lean();

    return NextResponse.json(
      {
        success: true,
        sessions: sessions.map((session) => ({
          id: session._id.toString(),
          deviceName: session.deviceName,
          createdAt: session.createdAt,
          lastUsedAt: session.lastUsedAt,
          expiresAt: session.expiresAt,
          isCurrent: session._id.toString() === currentUser.sessionId,
        })),
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

  } catch (error) {
    console.error("Fetch sessions error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to retrieve your devices.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
