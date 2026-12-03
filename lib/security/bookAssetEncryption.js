
import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

// ==========================================
// CONFIGURATION
// ==========================================

const ALGORITHM = "aes-256-gcm";

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

// Identifies files encrypted with this format.
// This also helps us detect unsupported formats.

const FILE_HEADER = Buffer.from("KB01");

// Header + IV + authentication tag.

const METADATA_LENGTH =
  FILE_HEADER.length + IV_LENGTH + AUTH_TAG_LENGTH;

// ==========================================
// GET ENCRYPTION KEY
// ==========================================

function getEncryptionKey() {
  const encodedKey = process.env.BOOK_ASSET_ENCRYPTION_KEY;

  if (!encodedKey) {
    throw new Error(
      "BOOK_ASSET_ENCRYPTION_KEY is not configured."
    );
  }

  const key = Buffer.from(encodedKey.trim(), "base64");

  // AES-256 requires exactly 32 bytes.

  if (
    key.length !== 32 ||
    key.toString("base64") !== encodedKey.trim()
  ) {
    throw new Error(
      "BOOK_ASSET_ENCRYPTION_KEY must be a valid base64-encoded 32-byte key."
    );
  }

  return key;
}

// ==========================================
// ENCRYPT BOOK ASSET
// ==========================================

export function encryptBookAsset(input) {
  if (!Buffer.isBuffer(input)) {
    throw new TypeError(
      "Encryption input must be a Buffer."
    );
  }

  const key = getEncryptionKey();

  // Generate a new random IV for every encryption.
  // Never reuse an IV with the same AES-GCM key.

  const iv = randomBytes(IV_LENGTH);

  const cipher = createCipheriv(
    ALGORITHM,
    key,
    iv
  );

  const encrypted = Buffer.concat([
    cipher.update(input),
    cipher.final(),
  ]);

  // Authentication tag helps detect tampering.

  const authTag = cipher.getAuthTag();

  // File structure:
  //
  // [4 bytes header]
  // [12 bytes IV]
  // [16 bytes authentication tag]
  // [encrypted content]

  return Buffer.concat([
    FILE_HEADER,
    iv,
    authTag,
    encrypted,
  ]);
}

// ==========================================
// DECRYPT BOOK ASSET
// ==========================================

export function decryptBookAsset(input) {
  if (!Buffer.isBuffer(input)) {
    throw new TypeError(
      "Decryption input must be a Buffer."
    );
  }

  if (input.length < METADATA_LENGTH) {
    throw new Error(
      "Invalid encrypted asset."
    );
  }

  // Check the file format.

  const header = input.subarray(0, FILE_HEADER.length);

  if (!header.equals(FILE_HEADER)) {
    throw new Error(
      "Unsupported encrypted asset format."
    );
  }

  // Extract the encryption metadata.

  let offset = FILE_HEADER.length;

  const iv = input.subarray(
    offset,
    offset + IV_LENGTH
  );

  offset += IV_LENGTH;

  const authTag = input.subarray(
    offset,
    offset + AUTH_TAG_LENGTH
  );

  offset += AUTH_TAG_LENGTH;

  const encryptedContent = input.subarray(offset);

  try {
    const key = getEncryptionKey();

    const decipher = createDecipheriv(
      ALGORITHM,
      key,
      iv
    );

    decipher.setAuthTag(authTag);

    // Decryption will fail if the encrypted content
    // or authentication tag has been modified.

    return Buffer.concat([
      decipher.update(encryptedContent),
      decipher.final(),
    ]);
  } catch {
    throw new Error(
      "Unable to decrypt asset. The data may be corrupted or the encryption key may be incorrect."
    );
  }
}
