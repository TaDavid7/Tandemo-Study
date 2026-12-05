// Daily per-user counters (UsageLog for PDF imports, TtsUsageLog for Google TTS calls).

/** Today at local midnight: the day a usage counter belongs to. */
function getTodayDateOnly() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Takes one of today's `limit` uses for this user, atomically. Returns the day it was
 * counted on (pass it to releaseDailyUse), or null when today's uses are gone.
 * The upsert creates the day's counter on first use. A duplicate-key error means the
 * counter already exists and the filter didn't match it: either the user is at the
 * limit, or another request created the counter a moment ago. A plain update then
 * tells the two apart.
 */
async function reserveDailyUse(Model, userId, limit) {
  if (!(limit > 0)) return null;
  const date = getTodayDateOnly();
  const filter = { userId, date, count: { $lt: limit } };
  const update = { $inc: { count: 1 } };
  try {
    await Model.updateOne(filter, update, { upsert: true });
    return date;
  } catch (e) {
    if (e?.code !== 11000) throw e;
  }
  const r = await Model.updateOne(filter, update);
  return r.modifiedCount === 1 ? date : null;
}

/** Gives back a use taken by reserveDailyUse, for work that failed. */
async function releaseDailyUse(Model, userId, date) {
  await Model.updateOne({ userId, date, count: { $gt: 0 } }, { $inc: { count: -1 } });
}

module.exports = { getTodayDateOnly, reserveDailyUse, releaseDailyUse };
