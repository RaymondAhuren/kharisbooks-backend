
import mongoose from "mongoose";

const { Schema, models, model } = mongoose;

// ==========================================
// USER SCHEMA
// ==========================================

const UserSchema = new Schema(
  {
    // ======================================
    // BASIC INFORMATION
    // ======================================

    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [80, "Name cannot exceed 80 characters"],
    },

    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    //   index: true,
    },

    // ======================================
    // AUTHENTICATION
    // ======================================

    passwordHash: {
      type: String,
      select: false,
      default: null,
    },

    googleId: {
      type: String,
      default: null,
      select: false,
    },

    authProvider: {
      type: String,
      enum: ["local", "google", "both"],
      default: "local",
    },

    // ======================================
    // ACCOUNT ROLE
    // ======================================

    role: {
      type: String,
      enum: ["customer", "admin"],
      default: "customer",
      required: true,
    },

    // ======================================
    // EMAIL VERIFICATION
    // ======================================

    isEmailVerified: {
      type: Boolean,
      default: false,
    },

    emailVerificationTokenHash: {
      type: String,
      default: null,
      select: false,
    },

    emailVerificationExpires: {
      type: Date,
      default: null,
      select: false,
    },

    // ======================================
    // PASSWORD RESET
    // ======================================

    passwordResetTokenHash: {
      type: String,
      default: null,
      select: false,
    },

    passwordResetExpires: {
      type: Date,
      default: null,
      select: false,
    },

    // ======================================
    // SESSION MANAGEMENT
    // ======================================

    sessionVersion: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },

    // ======================================
    // ACCOUNT STATUS
    // ======================================

    isActive: {
      type: Boolean,
      default: true,
    },

    suspendedAt: {
      type: Date,
      default: null,
    },

    suspensionReason: {
      type: String,
      default: null,
      maxlength: 500,
    },

    // ======================================
    // LOGIN TRACKING
    // ======================================

    lastLoginAt: {
      type: Date,
      default: null,
    },

    lastPasswordChangeAt: {
      type: Date,
      default: null,
    },

    // ======================================
    // TIMESTAMPS
    // ======================================
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// ==========================================
// INDEXES
// ==========================================



// Prevent multiple accounts from using
// the same Google account.
UserSchema.index(
  { googleId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      googleId: { $type: "string" },
    },
  }
);

// Useful for filtering customers and admins.
UserSchema.index({ role: 1, isActive: 1 });

// ==========================================
// VALIDATION
// ==========================================

// A local account must have a password.
// A Google-only account must have a Google ID.
UserSchema.pre("validate", function () {
  if (
    (this.authProvider === "local" ||
      this.authProvider === "both") &&
    !this.passwordHash
  ) {
    this.invalidate(
      "passwordHash",
      "A password is required for this authentication method."
    );
  }

  if (
    (this.authProvider === "google" ||
      this.authProvider === "both") &&
    !this.googleId
  ) {
    this.invalidate(
      "googleId",
      "A Google account ID is required."
    );
  }
});

// ==========================================
// MODEL EXPORT
// ==========================================

const User =
  models.User || model("User", UserSchema);

export default User;
