const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const Media = require("../models/Media");
const Flashcard = require("../models/Flashcard");
const auth = require("../middleware/auth");
const { sha256, findOrStore, openDownload } = require("../lib/media");
const { sniffAudioType } = require("../lib/audioType");

const router = express.Router();

// Same as MAX_MEDIA_BYTES in frontend/src/lib/folderFile.ts and folderDetails.md.
const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 500;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MEDIA_BYTES, files: 1 },
});

/** upload.single("file"), answering with a readable error instead of a 500 when it fails. */
function receiveFile(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: `Audio files can be at most ${MAX_MEDIA_BYTES / 1024 / 1024} MB.` });
    }
    return res.status(400).json({ error: err.message || "Upload failed" });
  });
}

// GET /api/media/:id — the clip's bytes, for a user who has a card that uses it.
router.get("/:id", auth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: "not found" });
    const [media, used] = await Promise.all([
      Media.findById(id).lean(),
      Flashcard.exists({ user: req.user._id, "audio.media": id }),
    ]);
    if (!media || !used) return res.status(404).json({ error: "not found" });

    // A clip never changes once stored, so its hash is a stable ETag.
    const etag = `"${media.hash}"`;
    res.set({
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: etag,
    });
    if (req.headers["if-none-match"] === etag) return res.status(304).end();

    res.set({ "Content-Type": media.mimeType, "Content-Length": String(media.size) });
    const stream = openDownload(media.fileId);
    stream.once("error", (e) => {
      console.error("Media stream failed:", e?.message || e);
      if (!res.headersSent) res.status(404).json({ error: "not found" });
      else res.destroy();
    });
    stream.pipe(res);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/media — upload a clip (multipart, field "file"; optional field "text").
// The same bytes uploaded twice are stored once. Returns the clip's id.
router.post("/", auth, receiveFile, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "An audio file is required (field \"file\")." });
    const mimeType = sniffAudioType(req.file.buffer);
    if (!mimeType) {
      return res.status(415).json({ error: "Only MP3, OGG, M4A and WAV audio files can be uploaded." });
    }
    const text = typeof req.body?.text === "string" ? req.body.text.trim().slice(0, MAX_TEXT_CHARS) : "";
    const { media, created } = await findOrStore({
      kind: "upload",
      hash: sha256(req.file.buffer),
      buffer: req.file.buffer,
      mimeType,
      text,
      userId: req.user._id,
    });
    res.status(created ? 201 : 200).json({ _id: media._id, mimeType: media.mimeType, size: media.size, hash: media.hash });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
module.exports.MAX_MEDIA_BYTES = MAX_MEDIA_BYTES;
