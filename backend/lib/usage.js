// Daily per-user counters (UsageLog for PDF imports, TtsUsageLog for Google TTS calls).

/** Today at local midnight: the day a usage counter belongs to. */
function getTodayDateOnly() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Takes one of today's `limit` uses for this user, atomically. Returns the day it was
 * counted on (pass it to releaseDailyUse), or null when today's uses are gone.
 * When the user is at the limit, the filter matches nothing, so the upsert tries to
 * insert a second document for the same day and the unique index refuses it.
 */
async function reserveDailyUse(Model, userId, limit) {
  if (!(limit > 0)) return null;
  const date = getTodayDateOnly();
  try {
    await Model.updateOne(
      { userId, date, count: { $lt: limit } },
      { $inc: { count: 1 } },
      { upsert: true }
    );
    return date;
  } catch (e) {
    if (e?.code === 11000) return null;
    throw e;
  }
}

/** Gives back a use taken by reserveDailyUse, for work that failed. */
async function releaseDailyUse(Model, userId, date) {
  await Model.updateOne({ userId, date, count: { $gt: 0 } }, { $inc: { count: -1 } });
}

module.exports = { getTodayDateOnly, reserveDailyUse, releaseDailyUse };
