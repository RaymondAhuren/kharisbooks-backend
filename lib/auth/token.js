
import "server-only";

import { SignJWT, jwtVerify } from "jose";

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is missing from environment variables.");
}

if (Buffer.byteLength(JWT_SECRET, "utf8") < 32) {
  throw new Error("JWT_SECRET must contain at least 32 bytes.");
}

const secret = new TextEncoder().encode(JWT_SECRET);

const ISSUER = "kharisbooks";
const AUDIENCE = "kharisbooks-users";
const SESSION_DURATION = "7d";

export async function createAuthToken(user, sessionId) {
  if (!sessionId) {
    throw new Error("A session ID is required to create an auth token.");
  }

  return new SignJWT({
    sid: sessionId.toString(),
    sessionVersion: user.sessionVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user._id.toString())
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(SESSION_DURATION)
    .sign(secret);
}

export async function verifyAuthToken(token) {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    if (
  typeof payload.sub !== "string" ||
  typeof payload.sid !== "string" ||
  !Number.isSafeInteger(payload.sessionVersion) ||
  payload.sessionVersion < 0
) {
  return null;
}
    return payload;
  } catch {
    return null;
  }
}
