
import "server-only";

import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

// Hash a password before saving it to MongoDB.
export async function hashPassword(password) {
  if (Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Password cannot exceed 72 bytes.");
  }

  return bcrypt.hash(password, SALT_ROUNDS);
}

// Compare a submitted password with its stored hash.
export async function comparePassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}
