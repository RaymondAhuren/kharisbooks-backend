
import "server-only";

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/getCurrentUser";

export async function requireAdmin() {
  // Check whether the user has a valid session.
  const user = await getCurrentUser();

  if (!user) {
    return {
      user: null,
      response: NextResponse.json(
        {
          success: false,
          message: "Authentication required. Please log in.",
        },
        { status: 401 }
      ),
    };
  }

  // Check whether the logged-in user is an admin.
  if (user.role !== "admin") {
    return {
      user: null,
      response: NextResponse.json(
        {
          success: false,
          message: "You are not authorised to access this resource.",
        },
        { status: 403 }
      ),
    };
  }

  // The user is authenticated and authorised.
  return {
    user,
    response: null,
  };
}
