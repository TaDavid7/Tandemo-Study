const test = require("node:test");
const assert = require("node:assert/strict");
const { getOrCreateClip, ttsConfig, ttsHash, synthesize, TtsError, DEFAULT_VOICE } = require("../lib/tts");

const KEY = "test-key-123";

/** In-memory stand-ins for MongoDB and Google, counting Google calls. */
function fakeDeps({ apiKey = KEY, voice = DEFAULT_VOICE, dailyLimit = 300, fail = false } = {}) {
  const clips = new Map(); // hash -> media
  const used = new Map(); // userId -> calls today
  const deps = {
    config: { apiKey, voice, dailyLimit },
    calls: [],
    clips,
    used,
    inFlight: new Map(),
    findClip: async (hash, userId) => {
      const m = clips.get(hash);
      if (m && !m.owners.includes(userId)) m.owners.push(userId);
      return m || null;
    },
    storeClip: async ({ hash, buffer, text, voice: v, userId }) => {
      const m = { _id: `m${clips.size + 1}`, hash, text, voice: v, size: buffer.length, owners: [userId] };
      clips.set(hash, m);
      return m;
    },
    synthesize: async (text, opts) => {
      deps.calls.push({ text, ...opts });
      await new Promise((r) => setTimeout(r, 5));
      if (fail) throw new TtsError("google_failed", "nope");
      return Buffer.from(`mp3:${text}`);
    },
    reserveCall: async (userId, limit) => {
      const n = used.get(userId) || 0;
      if (n >= limit) return null;
      used.set(userId, n + 1);
      return "today";
    },
    releaseCall: async (userId) => used.set(userId, (used.get(userId) || 1) - 1),
  };
  return deps;
}

test("the same text and voice calls Google only once", async () => {
  const deps = fakeDeps();
  const first = await getOrCreateClip({ text: "消しゴム", userId: "u1" }, deps);
  const again = await getOrCreateClip({ text: "消しゴム", userId: "u1" }, deps);
  const otherUser = await getOrCreateClip({ text: "消しゴム", userId: "u2" }, deps);
  assert.equal(deps.calls.length, 1);
  assert.equal(first.created, true);
  assert.equal(again.created, false);
  assert.equal(otherUser.created, false);
  assert.equal(again.media, first.media);
  assert.deepEqual(first.media.owners, ["u1", "u2"]);
  assert.equal(deps.used.get("u2") || 0, 0, "a cache hit doesn't count against the limit");
});

test("generating a whole set twice makes no new calls the second time", async () => {
  const deps = fakeDeps();
  const words = ["消しゴム", "消防車", "消える", "消防車"]; // one repeat
  const run = () => Promise.all(words.map((text) => getOrCreateClip({ text, userId: "u1" }, deps)));
  const first = await run();
  assert.equal(deps.calls.length, 3, "the repeated word waits for the call already in flight");
  assert.equal(first.filter((r) => r.created).length, 3);
  await run();
  assert.equal(deps.calls.length, 3);
  assert.equal(deps.used.get("u1"), 3);
});

test("the text is sent as-is, in the configured voice, with the key", async () => {
  const deps = fakeDeps({ voice: "ja-JP-Chirp3-HD-Aoede" });
  await getOrCreateClip({ text: "消防車", userId: "u1" }, deps);
  assert.deepEqual(deps.calls[0], { text: "消防車", apiKey: KEY, voice: "ja-JP-Chirp3-HD-Aoede" });
  // A different voice is a different clip.
  const other = fakeDeps();
  other.clips = deps.clips;
  other.findClip = deps.findClip;
  await getOrCreateClip({ text: "消防車", userId: "u1" }, other);
  assert.equal(other.calls.length, 1);
  assert.notEqual(ttsHash("ja-JP-Chirp3-HD-Aoede", "消防車"), ttsHash(DEFAULT_VOICE, "消防車"));
});

test("stops at the daily limit, and cache hits stay free", async () => {
  const deps = fakeDeps({ dailyLimit: 2 });
  await getOrCreateClip({ text: "一", userId: "u1" }, deps);
  await getOrCreateClip({ text: "二", userId: "u1" }, deps);
  await assert.rejects(getOrCreateClip({ text: "三", userId: "u1" }, deps), { code: "daily_limit", status: 429 });
  assert.equal(deps.calls.length, 2);
  const hit = await getOrCreateClip({ text: "一", userId: "u1" }, deps);
  assert.equal(hit.created, false);
  // Another user's limit is separate.
  assert.equal((await getOrCreateClip({ text: "三", userId: "u2" }, deps)).created, true);
});

test("a failed Google call gives the use back", async () => {
  const deps = fakeDeps({ fail: true });
  await assert.rejects(getOrCreateClip({ text: "一", userId: "u1" }, deps), { code: "google_failed" });
  assert.equal(deps.used.get("u1"), 0);
  assert.equal(deps.clips.size, 0);
});

test("without a key, cached clips still work and new ones fail clearly", async () => {
  const deps = fakeDeps();
  await getOrCreateClip({ text: "一", userId: "u1" }, deps);
  deps.config.apiKey = "";
  assert.equal((await getOrCreateClip({ text: "一", userId: "u2" }, deps)).created, false);
  await assert.rejects(getOrCreateClip({ text: "二", userId: "u1" }, deps), (e) => {
    assert.equal(e.code, "not_configured");
    assert.equal(e.status, 503);
    assert.match(e.message, /GOOGLE_TTS_API_KEY/);
    return true;
  });
  assert.equal(deps.calls.length, 1);
});

test("someone else's failed call doesn't fail a waiting request", async () => {
  const deps = fakeDeps({ dailyLimit: 1 });
  deps.used.set("u1", 1); // u1 is out of calls
  const [a, b] = await Promise.allSettled([
    getOrCreateClip({ text: "一", userId: "u1" }, deps),
    getOrCreateClip({ text: "一", userId: "u2" }, deps),
  ]);
  assert.equal(a.status, "rejected");
  assert.equal(b.status, "fulfilled");
  assert.equal(b.value.created, true);
});

test("config reads the environment, with defaults", () => {
  assert.deepEqual(ttsConfig({}), { apiKey: "", voice: DEFAULT_VOICE, dailyLimit: 300 });
  assert.deepEqual(
    ttsConfig({ GOOGLE_TTS_API_KEY: " k ", TTS_VOICE: "ja-JP-Chirp3-HD-Aoede", TTS_DAILY_LIMIT: "50" }),
    { apiKey: "k", voice: "ja-JP-Chirp3-HD-Aoede", dailyLimit: 50 }
  );
  assert.equal(ttsConfig({ TTS_DAILY_LIMIT: "lots" }).dailyLimit, 300);
});

test("synthesize sends the key in a header, not the URL, and never repeats it in errors", async () => {
  let seen;
  const ok = async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, json: async () => ({ audioContent: Buffer.from("abc").toString("base64") }) };
  };
  const audio = await synthesize("消防車", { apiKey: KEY, voice: DEFAULT_VOICE, fetchImpl: ok });
  assert.equal(audio.toString(), "abc");
  assert.ok(!seen.url.includes(KEY));
  assert.equal(seen.init.headers["x-goog-api-key"], KEY);
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body, {
    input: { text: "消防車" },
    voice: { languageCode: "ja-JP", name: DEFAULT_VOICE },
    audioConfig: { audioEncoding: "MP3" },
  });

  const refused = async () => ({
    ok: false, status: 400, json: async () => ({ error: { message: `API key not valid: ${KEY}` } }),
  });
  await assert.rejects(synthesize("x", { apiKey: KEY, voice: DEFAULT_VOICE, fetchImpl: refused }), (e) => {
    assert.equal(e.code, "google_failed");
    assert.ok(!e.message.includes(KEY));
    return true;
  });
});
