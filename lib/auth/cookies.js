
import "server-only";

import { cookies } from "next/headers";

export const AUTH_COOKIE_NAME = "kharisbooks_session";

const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
};

// Set the authentication cookie on a NextResponse.
export function setAuthCookie(response, token) {
  response.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: token,
    ...cookieOptions,
    maxAge: SESSION_MAX_AGE,
    expires: new Date(Date.now() + SESSION_MAX_AGE * 1000),
  });

  return response;
}

// Read the authentication cookie in a Server Component,
// Route Handler or Server Action.
export async function getAuthCookie() {
  const cookieStore = await cookies();

  return cookieStore.get(AUTH_COOKIE_NAME)?.value || null;
}

// Clear the authentication cookie.
export function clearAuthCookie(response) {
  response.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: "",
    ...cookieOptions,
    maxAge: 0,
    expires: new Date(0),
  });

  return response;
}
