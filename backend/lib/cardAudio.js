// Making the missing audio clips for one card or a whole folder.
const Flashcard = require("../models/Flashcard");
const Media = require("../models/Media");
const { getOrCreateClip, TtsError } = require("./tts");
const { deleteUnusedMedia, mediaIdsOf } = require("./media");
const { missingLines, audioForQuestion } = require("./cardLines");

/** The ids, among these cards' audio, of clips that still exist. */
async function liveMediaIds(cards) {
  const ids = mediaIdsOf(cards);
  if (!ids.length) return new Set();
  const found = await Media.find({ _id: { $in: ids } }).select("_id").lean();
  return new Set(found.map((m) => String(m._id)));
}

/**
 * Makes (or takes from the cache) a clip for each vocab line of `card` that has none,
 * and saves them on the card. Stops early at `deadline` (ms timestamp) or on the first
 * error, keeping the clips made so far. The save only goes through if the question
 * hasn't been edited in the meantime.
 * Returns { made, reused, left, error } where left = lines still without a clip.
 */
async function fillCardAudio(card, userId, liveIds, deadline = Infinity) {
  const missing = missingLines(card.question, card.audio, liveIds);
  const result = { made: 0, reused: 0, left: missing.length, error: null };
  const got = new Map(); // text -> media id
  for (const text of missing) {
    if (Date.now() >= deadline) break;
    try {
      const { media, created } = await getOrCreateClip({ text, userId });
      got.set(text, media._id);
      if (created) result.made++;
      else result.reused++;
    } catch (e) {
      result.error = e;
      break;
    }
  }
  result.left = missing.length - got.size;
  if (!got.size) return result;

  const kept = (card.audio || []).filter((a) => liveIds.has(String(a.media)) && !got.has(a.text));
  const added = [...got].map(([text, media]) => ({ text, media }));
  const audio = audioForQuestion(card.question, [...kept, ...added]);
  const saved = await Flashcard.updateOne(
    { _id: card._id, user: userId, question: card.question },
    { $set: { audio } }
  );
  if (!saved.matchedCount) {
    // Deleted or edited while we worked: don't attach clips to the wrong lines.
    await deleteUnusedMedia(added.map((a) => a.media));
    result.left = missing.length;
  }
  for (const a of added) liveIds.add(String(a.media));
  return result;
}

/** A TtsError (or anything else) as { code, message } for a JSON response. */
const describeError = (e) =>
  e instanceof TtsError ? { code: e.code, message: e.message } : { code: "error", message: e?.message || "Something went wrong." };

/**
 * Fills in missing audio for the cards of a folder, `concurrency` cards at a time, for
 * about `budgetMs`. The browser calls again while cardsLeft > 0, which keeps every
 * request well under proxy timeouts and gives it progress to show.
 * Stops for good at the daily limit (or any other error) and says so in `stopped`.
 */
async function fillFolderAudio(folderId, userId, { budgetMs = 10_000, concurrency = 3 } = {}) {
  const cards = await Flashcard.find({ folder: folderId, user: userId }).select("question audio").sort({ _id: 1 }).lean();
  const liveIds = await liveMediaIds(cards);
  const todo = cards.filter((c) => missingLines(c.question, c.audio, liveIds).length > 0);
  const deadline = Date.now() + budgetMs;

  const out = { made: 0, reused: 0, cardsToDo: todo.length, cardsDone: 0, cardsLeft: todo.length, stopped: null };
  let next = 0;
  let stopError = null;
  const worker = async () => {
    while (!stopError && next < todo.length && Date.now() < deadline) {
      const r = await fillCardAudio(todo[next++], userId, liveIds, deadline);
      out.made += r.made;
      out.reused += r.reused;
      if (r.error) stopError ??= r.error;
      else if (r.left === 0) out.cardsDone++;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  out.cardsLeft = todo.length - out.cardsDone;
  if (stopError) out.stopped = describeError(stopError);
  return out;
}

module.exports = { liveMediaIds, fillCardAudio, fillFolderAudio, describeError };
