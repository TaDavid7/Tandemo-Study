const test = require("node:test");
const assert = require("node:assert/strict");
const { nextSchedule, todayBounds, parseTzOffset } = require("../lib/schedule");

const AGAIN = 0, HARD = 1, GOOD = 2, EASY = 3;
const NOW = new Date("2026-03-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

test("Good reviews space out: 1 day, 6 days, then interval × ease", () => {
  let card = {};
  const intervals = [];
  for (let i = 0; i < 4; i++) {
    card = nextSchedule(card, GOOD, NOW);
    intervals.push(card.interval);
  }
  assert.deepEqual(intervals, [1, 6, 15, 38]);
  assert.equal(card.reps, 4);
});

test("Again restarts the card tomorrow and counts a lapse", () => {
  const card = nextSchedule({ ease: 2.5, interval: 15, reps: 3, lapses: 1, lastReviewedAt: NOW }, AGAIN, NOW);
  assert.equal(card.interval, 1);
  assert.equal(card.reps, 0);
  assert.equal(card.lapses, 2);
});

test("grades move ease the right way, within 1.3 to 3.0", () => {
  const easeAfter = (ease, grade) => nextSchedule({ ease }, grade, NOW).ease;
  assert.ok(Math.abs(easeAfter(2.5, AGAIN) - 2.3) < 1e-9);
  assert.ok(Math.abs(easeAfter(2.5, HARD) - 2.35) < 1e-9);
  assert.equal(easeAfter(2.5, GOOD), 2.5);
  assert.ok(Math.abs(easeAfter(2.5, EASY) - 2.65) < 1e-9);
  assert.equal(easeAfter(1.3, AGAIN), 1.3);
  assert.equal(easeAfter(3, EASY), 3);
});

test("due is `interval` days after the review", () => {
  const card = nextSchedule({ reps: 1, interval: 1, lastReviewedAt: NOW }, GOOD, NOW);
  // Compared in days, as a daylight saving change in the server's timezone can shift it by an hour.
  assert.equal(Math.round((card.due - NOW) / DAY), 6);
  assert.equal(card.lastReviewedAt, NOW);
});

test("firstReviewedAt is only set by the first review", () => {
  assert.equal(nextSchedule({}, AGAIN, NOW).firstReviewedAt, NOW);
  assert.ok(!("firstReviewedAt" in nextSchedule({ reps: 0, lastReviewedAt: NOW }, GOOD, NOW)));
});

test("todayBounds uses the user's day, not the server's", () => {
  // 02:00 UTC is still the evening before in New York (UTC-4, offset 240).
  const newYork = todayBounds(new Date("2026-07-02T02:00:00Z"), 240);
  assert.equal(newYork.start.toISOString(), "2026-07-01T04:00:00.000Z");
  assert.equal(newYork.end.toISOString(), "2026-07-02T03:59:59.999Z");
  // 20:00 UTC is already the next morning in Tokyo (UTC+9, offset -540).
  const tokyo = todayBounds(new Date("2026-07-01T20:00:00Z"), -540);
  assert.equal(tokyo.start.toISOString(), "2026-07-01T15:00:00.000Z");
});

test("parseTzOffset accepts real offsets and rejects anything else", () => {
  assert.equal(parseTzOffset("240"), 240);
  assert.equal(parseTzOffset("-540"), -540);
  assert.equal(parseTzOffset("0"), 0);
  for (const bad of [undefined, "", "abc", "841"]) assert.equal(parseTzOffset(bad), undefined);
});
