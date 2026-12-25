import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    firebaseUid: {
      type: String,
      required: true,
      unique: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    profilePicture: {
      type: String,
      default: "",
    },
    customProfilePicture: {
      type: Boolean,
      default: false,
    },
    customName: {
      type: Boolean,
      default: false,
    },
    coverPhoto: {
      type: String,
      default: "",
      // Excluded by default so auth middleware & Redis user cache stay small/fast
      select: false,
    },
    username: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 30,
      default: "",
    },
    about: {
      type: String,
      trim: true,
      maxlength: 160,
      default: "",
    },
    statusText: {
      type: String,
      trim: true,
      maxlength: 80,
      default: "",
    },
    location: {
      type: String,
      trim: true,
      maxlength: 80,
      default: "",
    },
    website: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 24,
      default: "",
    },
    timezone: {
      type: String,
      trim: true,
      maxlength: 64,
      default: "Asia/Kolkata",
    },
    socialLinks: {
      github: { type: String, trim: true, maxlength: 200, default: "" },
      linkedin: { type: String, trim: true, maxlength: 200, default: "" },
      twitter: { type: String, trim: true, maxlength: 200, default: "" },
      instagram: { type: String, trim: true, maxlength: 200, default: "" },
    },
    authProvider: {
      type: String,
      enum: ["google", "password", "other"],
      default: "google",
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    // Increment to immediately revoke all active JWT sessions across all devices
    tokenVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastLoginAt: {
      type: Date,
      default: Date.now,
    },
    loginCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

// Unique username only when non-empty so users without a handle never collide
userSchema.index(
  { username: 1 },
  {
    unique: true,
    partialFilterExpression: { username: { $type: "string", $gt: "" } },
  }
);

const User = mongoose.model("User", userSchema);
export default User;
