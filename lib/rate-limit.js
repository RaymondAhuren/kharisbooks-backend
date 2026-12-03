
import "server-only";

import { createHmac } from "node:crypto";
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";

// Keep all rate-limit policies in one place.
const rateLimitPolicies = {
  login: { limit: 5, windowMs: 15 * 60 * 1000 },
  register: { limit: 3, windowMs: 60 * 60 * 1000 },

  forgotPassword: { limit: 3, windowMs: 60 * 60 * 1000 },
  forgotPasswordEmail: { limit: 3, windowMs: 60 * 60 * 1000 },

  resetPassword: { limit: 5, windowMs: 15 * 60 * 1000 },
  verifyResetToken: { limit: 10, windowMs: 15 * 60 * 1000 },

  googleLogin: { limit: 10, windowMs: 15 * 60 * 1000 },
verifyEmail: {
  limit: 10,
  windowMs: 15 * 60 * 1000,
},
resendVerification: {
  limit: 3,
  windowMs: 60 * 60 * 1000,
},
resendPasswordReset: {
  limit: 3,
  windowMs: 60 * 60 * 1000,
},
registerEmail: {
  limit: 3,
  windowMs: 60 * 60 * 1000,
},
changePassword: {
  limit: 5,
  windowMs: 15 * 60 * 1000,
},
  checkout: { limit: 10, windowMs: 10 * 60 * 1000 },
  review: { limit: 5, windowMs: 60 * 60 * 1000 },
  search: { limit: 60, windowMs: 60 * 1000 },
};

// Create the Redis connection only when it is first needed.
let redis;
const rateLimiters = new Map();

function getRedis() {
  if (redis) return redis;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    throw new Error("Upstash Redis environment variables are missing.");
  }

  redis = new Redis({
    url,
    token,
  });

  return redis;
}

// Hash identifiers so raw IP addresses and email addresses
// are not used as Redis keys.
function hashIdentifier(identifier) {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is missing.");
  }

  return createHmac("sha256", secret)
    .update(String(identifier).trim().toLowerCase())
    .digest("hex");
}

// Create one reusable rate limiter for each policy.
function getRateLimiter(policyName) {
  if (rateLimiters.has(policyName)) {
    return rateLimiters.get(policyName);
  }

  const policy = rateLimitPolicies[policyName];

  if (!policy) {
    throw new Error(`Unknown rate-limit policy: ${policyName}`);
  }

  const limiter = new Ratelimit({
    redis: getRedis(),

    limiter: Ratelimit.slidingWindow(
      policy.limit,
      `${Math.ceil(policy.windowMs / 1000)} s`
    ),

    prefix: `kharisbooks:ratelimit:${policyName}`,

    analytics: false,
  });

  rateLimiters.set(policyName, limiter);

  return limiter;
}

// Check whether an identifier has exceeded its limit.
export async function checkRateLimit(policyName, identifier) {
  if (!identifier) {
    throw new Error("Rate-limit identifier is required.");
  }

  const limiter = getRateLimiter(policyName);
  const hashedIdentifier = hashIdentifier(identifier);

  const result = await limiter.limit(hashedIdentifier);

  const retryAfter = Math.max(
    1,
    Math.ceil((result.reset - Date.now()) / 1000)
  );

  return {
    success: result.success,
    limit: result.limit,
    remaining: result.remaining,
    reset: result.reset,
    retryAfter,
  };
}

// Get the client's IP address.
export function getClientIp(request) {
  return (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}
