// Which lines of a card's question get audio. The same rules as backend/lib/cardLines.js;
// keep the two in step.
//
// A kanji card's question is several lines, e.g. "消\n消しゴム\n消防車": line 1 is the
// kanji, the rest are words that use it. A lone kanji has many readings, so it gets
// no clip of its own; every other non-empty line does.

/** The question's non-empty lines, trimmed, without repeats. */
export function questionLines(question: string): string[] {
  return [...new Set(question.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
}

/** The lines that get a generated clip: questionLines, minus line 1 when it's a single character. */
export function vocabLines(question: string): string[] {
  const first = question.split(/\r?\n/)[0]?.trim() ?? "";
  const skip = [...first].length === 1 ? first : null; // [...s] counts characters, not UTF-16 units
  return questionLines(question).filter((line, i) => !(i === 0 && line === skip));
}

/** Whether some vocab line of the card has no clip yet. */
export function needsAudio(card: { question: string; audio?: { text: string }[] }) {
  const have = new Set((card.audio ?? []).map((a) => a.text));
  return vocabLines(card.question).some((line) => !have.has(line));
}
