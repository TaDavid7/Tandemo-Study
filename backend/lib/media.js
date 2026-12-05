// Storing audio clips: GridFS for the bytes, the Media model for what they are.
const crypto = require("crypto");
const mongoose = require("mongoose");
const Media = require("../models/Media");
const Flashcard = require("../models/Flashcard");

const BUCKET = "media";

function bucket() {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });
}

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

/** Writes `buffer` to GridFS and returns the new file's id. */
function writeFile(buffer, filename, mimeType) {
  return new Promise((resolve, reject) => {
    const stream = bucket().openUploadStream(filename, { metadata: { contentType: mimeType } });
    stream.once("error", reject);
    stream.once("finish", () => resolve(stream.id));
    stream.end(buffer);
  });
}

async function deleteFile(fileId) {
  try {
    await bucket().delete(fileId);
  } catch (e) {
    // Already gone is fine; anything else is worth a log line but shouldn't fail the request.
    if (!/not found/i.test(e?.message || "")) console.error("GridFS delete failed:", e?.message || e);
  }
}

function openDownload(fileId) {
  return bucket().openDownloadStream(fileId);
}

/**
 * Finds the clip with this kind and hash, or stores `buffer` as a new one. Either way
 * `userId` is added to its owners. Two requests storing the same clip at once end up
 * with one clip: the loser of the unique index deletes the file it wrote.
 * Returns { media, created }.
 */
async function findOrStore({ kind, hash, buffer, mimeType, text = "", voice = "", userId }) {
  const existing = await Media.findOneAndUpdate(
    { kind, hash },
    { $addToSet: { owners: userId } },
    { new: true }
  );
  if (existing) return { media: existing, created: false };

  const fileId = await writeFile(buffer, hash, mimeType);
  try {
    const media = await Media.create({
      kind, hash, text, voice, mimeType, size: buffer.length, fileId, owners: [userId],
    });
    return { media, created: true };
  } catch (e) {
    await deleteFile(fileId);
    if (e?.code !== 11000) throw e;
    const media = await Media.findOneAndUpdate(
      { kind, hash },
      { $addToSet: { owners: userId } },
      { new: true }
    );
    return { media, created: false };
  }
}

/** The media ids used by these cards (plain objects or documents with an `audio` list). */
function mediaIdsOf(cards) {
  const ids = new Set();
  for (const c of cards) for (const a of c?.audio || []) if (a?.media) ids.add(String(a.media));
  return [...ids];
}

/**
 * Deletes each of these clips that no card uses anymore, with its file. Called after
 * cards are deleted or lose audio. Never throws: a clip left behind only costs space.
 */
async function deleteUnusedMedia(ids) {
  if (!ids.length) return;
  try {
    const objectIds = ids.map((id) => new mongoose.Types.ObjectId(String(id)));
    const stillUsed = new Set(
      (await Flashcard.distinct("audio.media", { "audio.media": { $in: objectIds } })).map(String)
    );
    const unused = objectIds.filter((id) => !stillUsed.has(String(id)));
    if (!unused.length) return;
    const docs = await Media.find({ _id: { $in: unused } }).select("fileId").lean();
    await Media.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
    for (const d of docs) await deleteFile(d.fileId);
  } catch (e) {
    console.error("Media cleanup failed:", e?.message || e);
  }
}

module.exports = { sha256, findOrStore, openDownload, mediaIdsOf, deleteUnusedMedia };
