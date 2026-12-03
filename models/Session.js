
import mongoose from "mongoose";

const { Schema, models, model } = mongoose;

const SessionSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      // index: true,
    },

    // Information about the device/browser.
    deviceName: {
      type: String,
      trim: true,
      maxlength: 150,
      default: "Unknown device",
    },

    userAgent: {
      type: String,
      maxlength: 500,
      default: null,
    },

    // Used for security auditing.
    ipAddress: {
      type: String,
      maxlength: 100,
      default: null,
    },

    // Last time this device was active.
    lastUsedAt: {
      type: Date,
      default: Date.now,
    },

    // Session expiration.
    expiresAt: {
      type: Date,
      required: true,
    },

    // Null means the session is still active.
    revokedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Find active sessions belonging to a user.
SessionSchema.index({
  userId: 1,
  revokedAt: 1,
  createdAt: -1,
});

// Automatically clean up expired sessions.
// MongoDB's TTL cleanup runs in the background.
SessionSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

const Session =
  models.Session || model("Session", SessionSchema);

export default Session;
