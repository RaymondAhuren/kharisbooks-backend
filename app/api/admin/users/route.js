
import { NextResponse } from "next/server";
import mongoose from "mongoose";

import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import { requireAdmin } from "@/lib/auth/requireAdmin";

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

// Escape special regex characters to prevent regex injection.
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(request) {
  try {
    // 1. Authenticate and authorise the admin.
    const { user, response } = await requireAdmin();

    if (response) return response;

    // 2. Connect to MongoDB.
    await dbConnect();

    // 3. Read query parameters.
    const { searchParams } = new URL(request.url);

    const rawLimit = Number(searchParams.get("limit") || 10);
    const cursor = searchParams.get("cursor");
    const search = (searchParams.get("search") || "").trim();

    // Validate limit.
    if (
      !Number.isInteger(rawLimit) ||
      rawLimit < 1 ||
      rawLimit > 100
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Limit must be between 1 and 100.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // Validate search length.
    if (search.length > 100) {
      return NextResponse.json(
        {
          success: false,
          message: "Search is too long.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // Validate pagination cursor.
    if (cursor && !mongoose.isValidObjectId(cursor)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid pagination cursor.",
        },
        { status: 400, headers: noStoreHeaders }
      );
    }

    // 4. Build database filter.
    const filter = {};

    if (search) {
      const searchRegex = new RegExp(escapeRegex(search), "i");

      filter.$or = [
        { name: searchRegex },
        { email: searchRegex },
      ];
    }

    // Get users older than the last user from the previous page.
    if (cursor) {
      filter._id = {
        $lt: new mongoose.Types.ObjectId(cursor),
      };
    }

    // 5. Fetch one extra record to check for another page.
    const users = await User.find(filter)
      .select(
        "name email role isEmailVerified isActive suspendedAt createdAt lastLoginAt"
      )
      .sort({ _id: -1 })
      .limit(rawLimit + 1)
      .lean();

    const hasNextPage = users.length > rawLimit;

    if (hasNextPage) {
      users.pop();
    }

    // 6. Return safe user information.
    const formattedUsers = users.map((user) => ({
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
      isActive: user.isActive,
      suspendedAt: user.suspendedAt,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
    }));

    const nextCursor =
      hasNextPage && users.length > 0
        ? users[users.length - 1]._id.toString()
        : null;

    return NextResponse.json(
      {
        success: true,
        users: formattedUsers,
        pagination: {
          limit: rawLimit,
          hasNextPage,
          nextCursor,
        },
      },
      { headers: noStoreHeaders }
    );
  } catch (error) {
    console.error("Admin fetch users error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to fetch users. Please try again.",
      },
      { status: 500, headers: noStoreHeaders }
    );
  }
}
