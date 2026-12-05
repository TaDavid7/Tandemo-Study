const mongoose = require("mongoose");

// One audio clip. The bytes live in GridFS (bucket "media", see lib/media.js); this
// document describes them. Clips are shared: the same text in the same voice, or the
// same uploaded file, is stored once however many cards and users use it.
const mediaSchema = new mongoose.Schema({
  // "tts": made by Google Text-to-Speech; hash = sha256(voice + "\n" + text).
  // "upload": a file someone uploaded; hash = sha256 of its bytes.
  kind: { type: String, enum: ["tts", "upload"], required: true },
  hash: { type: String, required: true },
  text: { type: String, default: "" },
  voice: { type: String, default: "" },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  fileId: { type: mongoose.Schema.Types.ObjectId, required: true }, // GridFS file
  // The users who made or uploaded this clip. A card can only use a clip its owner is
  // listed on, so nobody can attach (and then download) someone else's upload by its id.
  owners: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  createdAt: { type: Date, default: () => new Date() },
});

mediaSchema.index({ kind: 1, hash: 1 }, { unique: true });

module.exports = mongoose.model("Media", mediaSchema);
