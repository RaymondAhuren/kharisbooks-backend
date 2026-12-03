
import assert from "node:assert/strict";

import {
  encryptBookAsset,
  decryptBookAsset,
} from "../lib/security/bookAssetEncryption.js";

// Original content to protect.

const original = Buffer.from(
  "This is a private KharisBooks reading asset."
);

// Encrypt it.

const encrypted = encryptBookAsset(original);

// Confirm the encrypted data is different.

assert.notDeepEqual(encrypted, original);

// Decrypt it.

const decrypted = decryptBookAsset(encrypted);

// Confirm the original content is recovered.

assert.deepEqual(decrypted, original);

// Test tampering detection.

const modified = Buffer.from(encrypted);

// Change one byte of encrypted content.

modified[modified.length - 1] ^= 1;

assert.throws(
  () => decryptBookAsset(modified),
  /Unable to decrypt asset/
);

console.log("Encryption test passed.");
console.log("Decryption test passed.");
console.log("Tampering detection test passed.");
