// Which lines of a card's question get audio. Pure functions, no database.
//
// A kanji card's question is several lines, e.g. "消\n消しゴム\n消防車": line 1 is the
// kanji, the rest are words that use it. A lone kanji has many readings, so it gets
// no clip of its own; every other non-empty line does.

/** The question's non-empty lines, trimmed, without repeats. */
function questionLines(question) {
  return [...new Set(String(question ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
}

/** The lines that get a generated clip: questionLines, minus line 1 when it's a single character. */
function vocabLines(question) {
  const raw = String(question ?? "").split(/\r?\n/);
  const first = raw[0]?.trim() ?? "";
  const skip = [...first].length === 1 ? first : null; // [...s] counts characters, not UTF-16 units
  return questionLines(question).filter((line, i) => !(i === 0 && line === skip));
}

/**
 * The vocab lines that have no working clip yet. `liveIds` holds the media ids that
 * still exist; an entry pointing anywhere else counts as missing and is made again.
 */
function missingLines(question, audio, liveIds) {
  const have = new Set((audio || []).filter((a) => liveIds.has(String(a.media))).map((a) => a.text));
  return vocabLines(question).filter((line) => !have.has(line));
}

/** `audio` without entries for lines the question no longer has, in question order. */
function audioForQuestion(question, audio) {
  const lines = questionLines(question);
  return (audio || [])
    .filter((a) => lines.includes(a.text))
    .sort((a, b) => lines.indexOf(a.text) - lines.indexOf(b.text));
}

module.exports = { questionLines, vocabLines, missingLines, audioForQuestion };
