// Text-to-speech with Google Cloud Text-to-Speech (Chirp 3 HD voices).
//
// Settings (backend/.env):
//   GOOGLE_TTS_API_KEY  API key restricted to the Cloud Text-to-Speech API. Without it
//                       the app still runs; making new clips fails with a clear error,
//                       and clips already made can still be used.
//   TTS_VOICE           default ja-JP-Chirp3-HD-Charon
//   TTS_DAILY_LIMIT     Google calls per user per day, default 300. Cache hits are free.
//
// The key is sent in the x-goog-api-key header, never in the URL, so it can't end up
// in a log. It never leaves this server.
const { sha256 } = require("./media");

const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
const LANGUAGE_CODE = "ja-JP";
const DEFAULT_VOICE = "ja-JP-Chirp3-HD-Charon";
const DEFAULT_DAILY_LIMIT = 300;
// With the folder route's 10 s budget this keeps a request under the Next.js proxy's 30 s.
const REQUEST_TIMEOUT_MS = 15_000;

class TtsError extends Error {
  /** code: "not_configured" | "daily_limit" | "google_failed" */
  constructor(code, message) {
    super(message);
    this.name = "TtsError";
    this.code = code;
    this.status = { not_configured: 503, daily_limit: 429, google_failed: 502 }[code] || 500;
  }
}

function ttsConfig(env = process.env) {
  const limit = Number.parseInt(env.TTS_DAILY_LIMIT, 10);
  return {
    apiKey: (env.GOOGLE_TTS_API_KEY || "").trim(),
    voice: (env.TTS_VOICE || "").trim() || DEFAULT_VOICE,
    dailyLimit: Number.isFinite(limit) && limit >= 0 ? limit : DEFAULT_DAILY_LIMIT,
  };
}

/** The cache key of a clip: the same text in the same voice is the same clip. */
const ttsHash = (voice, text) => sha256(`${voice}\n${text}`);

/** Asks Google for `text` read aloud as MP3. Returns the audio as a Buffer. */
async function synthesize(text, { apiKey, voice, fetchImpl = fetch }) {
  let res;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        input: { text }, // kanji as-is: Google gets the pitch accent more right than from kana
        voice: { languageCode: LANGUAGE_CODE, name: voice },
        audioConfig: { audioEncoding: "MP3" },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new TtsError("google_failed", `Couldn't reach Google Text-to-Speech (${e?.name || "network error"}).`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.audioContent !== "string") {
    // Google's message (e.g. "API key not valid") helps; strip the key in case it's ever echoed.
    const detail = String(data?.error?.message || `HTTP ${res.status}`).split(apiKey).join("[key]").slice(0, 300);
    throw new TtsError("google_failed", `Google Text-to-Speech refused the request: ${detail}`);
  }
  return Buffer.from(data.audioContent, "base64");
}

/** The real storage and quota, backed by MongoDB. Loaded lazily so tests don't need it. */
function mongoDeps() {
  const Media = require("../models/Media");
  const TtsUsageLog = require("../models/TtsUsageLog");
  const { findOrStore } = require("./media");
  const { reserveDailyUse, releaseDailyUse } = require("./usage");
  return {
    config: ttsConfig(),
    findClip: (hash, userId) =>
      Media.findOneAndUpdate({ kind: "tts", hash }, { $addToSet: { owners: userId } }, { new: true }),
    storeClip: async ({ hash, buffer, text, voice, userId }) =>
      (await findOrStore({ kind: "tts", hash, buffer, mimeType: "audio/mpeg", text, voice, userId })).media,
    synthesize: (text, { apiKey, voice }) => synthesize(text, { apiKey, voice }),
    reserveCall: (userId, limit) => reserveDailyUse(TtsUsageLog, userId, limit),
    releaseCall: (userId, ticket) => releaseDailyUse(TtsUsageLog, userId, ticket),
    inFlight: sharedInFlight,
  };
}

// Clips being made right now, by hash, so two cards with the same word in one run
// (or two requests at once) wait for one Google call instead of making two.
const sharedInFlight = new Map();

/**
 * The clip for `text` in the configured voice: from the cache if it was ever made
 * (by anyone), otherwise from Google, counted against `userId`'s daily limit.
 * Returns { media, created } where created means Google was called.
 * Throws TtsError when the key is missing, the limit is reached or Google fails.
 */
async function getOrCreateClip({ text, userId }, deps = mongoDeps()) {
  const { config } = deps;
  const voice = config.voice;
  const hash = ttsHash(voice, text);

  const cached = await deps.findClip(hash, userId);
  if (cached) return { media: cached, created: false };

  const pending = deps.inFlight?.get(hash);
  if (pending) {
    // That call is counted against whoever started it; this user just gets to use the clip.
    // If it failed (their limit, say), fall through and try on this user's account.
    const made = await pending.catch(() => null);
    const media = made && (await deps.findClip(hash, userId));
    if (media) return { media, created: false };
  }

  const work = (async () => {
    if (!config.apiKey) {
      throw new TtsError("not_configured", "Text-to-speech isn't set up on this server (GOOGLE_TTS_API_KEY is missing).");
    }
    const ticket = await deps.reserveCall(userId, config.dailyLimit);
    if (!ticket) {
      throw new TtsError("daily_limit", `You've reached today's limit of ${config.dailyLimit} new audio clips. Try again tomorrow.`);
    }
    let buffer;
    try {
      buffer = await deps.synthesize(text, { apiKey: config.apiKey, voice });
    } catch (e) {
      await deps.releaseCall(userId, ticket);
      throw e instanceof TtsError ? e : new TtsError("google_failed", "Google Text-to-Speech failed.");
    }
    return deps.storeClip({ hash, buffer, text, voice, userId });
  })();

  deps.inFlight?.set(hash, work);
  try {
    return { media: await work, created: true };
  } finally {
    deps.inFlight?.delete(hash);
  }
}

module.exports = { TtsError, ttsConfig, ttsHash, synthesize, getOrCreateClip, DEFAULT_VOICE };
