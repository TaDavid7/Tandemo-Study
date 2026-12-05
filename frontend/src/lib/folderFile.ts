// The folder export/import file. The format is described in folderDetails.md
// at the root of the repo; keep the two in step.
//
// Version 1 is a .json file of questions and answers. Version 2 adds audio clips:
// a .tandemo.zip holding folder.json and a media/ folder (zip handling is in
// folderZip.ts). Nothing here touches the zip or the network, so it can be tested
// with plain `node --test`.
import type { Card } from "@/lib/api";
import { questionLines } from "./cardLines.ts";

export const FOLDER_FILE_FORMAT = "nandemo-folder";
/** Versions import reads. Export writes 1 for a folder without audio, 2 with. */
export const FOLDER_FILE_VERSIONS = [1, 2] as const;
export type FolderFileVersion = (typeof FOLDER_FILE_VERSIONS)[number];

/** Most cards one import may hold. Same as MAX_IMPORT_CARDS in backend/routes/flashcards.js. */
export const MAX_IMPORT_CARDS = 500;
/** Cards sent per request while importing. Same as IMPORT_BATCH_SIZE in backend/routes/flashcards.js. */
export const IMPORT_BATCH_SIZE = 25;
/** Longest question or answer, same as the card dialog and the server. */
export const MAX_CARD_CHARS = 500;
/** Largest .json file (or folder.json inside a zip) the import accepts. 500 full-length cards fit with room to spare. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Largest .tandemo.zip the import accepts. */
export const MAX_ZIP_BYTES = 50 * 1024 * 1024;
/** Largest audio clip. Same as MAX_MEDIA_BYTES in backend/routes/media.js. */
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
/** Most clips on one card. Same as MAX_AUDIO_PER_CARD in backend/routes/flashcards.js. */
export const MAX_AUDIO_PER_CARD = 20;
/** Audio file types a zip can hold, by extension. The server checks the bytes too. */
export const AUDIO_TYPES: Record<string, string> = { mp3: "audio/mpeg", ogg: "audio/ogg", m4a: "audio/mp4", wav: "audio/wav" };

/** A clip in the file: `file` is its name inside the zip's media/ folder. */
export type FolderFileAudio = { text: string; file: string };
export type FolderFileCard = { question: string; answer: string; audio?: FolderFileAudio[] };

export type FolderFile = {
  format: typeof FOLDER_FILE_FORMAT;
  version: FolderFileVersion;
  name: string;
  exportedAt?: string;
  cards: FolderFileCard[];
};

/**
 * The text of an export file (or of folder.json in a zip). `audioFiles` maps a media id
 * to its file name in media/; cards' clips are written only when it's given, and then
 * the file is version 2.
 */
export function buildFolderFile(name: string, cards: Card[], audioFiles?: Map<string, string>): string {
  const file: FolderFile = {
    format: FOLDER_FILE_FORMAT,
    version: audioFiles ? 2 : 1,
    name,
    exportedAt: new Date().toISOString(),
    cards: cards.map((c) => {
      const audio = audioFiles
        ? (c.audio ?? []).flatMap((a) => (audioFiles.has(a.media) ? [{ text: a.text, file: audioFiles.get(a.media)! }] : []))
        : [];
      return audio.length ? { question: c.question, answer: c.answer, audio } : { question: c.question, answer: c.answer };
    }),
  };
  return JSON.stringify(file, null, 2);
}

/** Starts a download of `data` as a file in the browser. */
export function downloadFile(fileName: string, data: Blob | string) {
  const blob = typeof data === "string" ? new Blob([data], { type: "application/json" }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking right after click() can cancel the download before it starts.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file name for a folder's export, safe on every operating system. */
export function exportFileName(folderName: string, zip = false) {
  const safe = folderName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim() || "folder";
  return zip ? `${safe}.tandemo.zip` : `${safe}.json`;
}

/** Whether a file name looks like a folder zip rather than a .json file. */
export const isZipName = (fileName: string) => /\.zip$/i.test(fileName);

/** A clip file name that's safe to use: no folders, and an audio extension. */
export function isSafeMediaName(name: string) {
  if (!name || name.length > 200 || /[\\/:*?"<>|\u0000-\u001f]/.test(name) || name.startsWith(".")) return false;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return ext in AUDIO_TYPES;
}

export type ParseResult =
  | { ok: true; name: string; cards: FolderFileCard[] }
  | { ok: false; errors: string[] };

const MAX_ERRORS_SHOWN = 5;

/**
 * Reads and checks an import file. Nothing is sent to the server unless the
 * whole file is valid. `fileName` names the folder when the file has no name.
 * `mediaFiles` holds the file names in the zip's media/ folder; it's null for a plain
 * .json file, which then can't have clips. Every clip must name a file that's there.
 */
export function parseFolderFile(text: string, fileName: string, mediaFiles: Set<string> | null = null): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errors: [mediaFiles ? "folder.json is not valid JSON." : "The file is not valid JSON."] };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ['The file must be a JSON object with a "cards" list.'] };
  }
  const obj = data as Record<string, unknown>;

  if (obj.format !== undefined && obj.format !== FOLDER_FILE_FORMAT) {
    return { ok: false, errors: [`"format" must be "${FOLDER_FILE_FORMAT}".`] };
  }
  if (obj.version !== undefined && !(FOLDER_FILE_VERSIONS as readonly unknown[]).includes(obj.version)) {
    return { ok: false, errors: [`This app reads version 1 and 2 files. This file is version ${String(obj.version)}.`] };
  }
  if (obj.name !== undefined && typeof obj.name !== "string") {
    return { ok: false, errors: ['"name" must be text.'] };
  }
  if (!Array.isArray(obj.cards)) {
    return { ok: false, errors: ['The file needs a "cards" list.'] };
  }
  if (obj.cards.length === 0) {
    return { ok: false, errors: ["The file has no cards."] };
  }
  if (obj.cards.length > MAX_IMPORT_CARDS) {
    return { ok: false, errors: [`The file has ${obj.cards.length} cards. An import can have at most ${MAX_IMPORT_CARDS}.`] };
  }

  const errors: string[] = [];
  const cards: FolderFileCard[] = [];
  obj.cards.forEach((raw, i) => {
    const n = i + 1;
    const c = raw as Record<string, unknown> | null;
    const question = typeof c?.question === "string" ? c.question.trim() : "";
    const answer = typeof c?.answer === "string" ? c.answer.trim() : "";
    if (!question) errors.push(`Card ${n}: "question" is missing or empty.`);
    else if (question.length > MAX_CARD_CHARS) errors.push(`Card ${n}: the question is longer than ${MAX_CARD_CHARS} characters.`);
    if (!answer) errors.push(`Card ${n}: "answer" is missing or empty.`);
    else if (answer.length > MAX_CARD_CHARS) errors.push(`Card ${n}: the answer is longer than ${MAX_CARD_CHARS} characters.`);

    const audio = parseCardAudio(c?.audio, question, mediaFiles, (msg) => errors.push(`Card ${n}: ${msg}`));
    cards.push(audio.length ? { question, answer, audio } : { question, answer });
  });
  if (errors.length) {
    const more = errors.length - MAX_ERRORS_SHOWN;
    return { ok: false, errors: more > 0 ? [...errors.slice(0, MAX_ERRORS_SHOWN), `…and ${more} more.`] : errors };
  }

  // .tandemo.zip is what export writes; .nandemo.zip is the older name, still accepted.
  const fromFile = fileName.replace(/(\.[nt]andemo)?\.(zip|json)$/i, "").trim();
  const name = (typeof obj.name === "string" && obj.name.trim()) || fromFile || "Imported folder";
  return { ok: true, name, cards };
}

/** Checks one card's "audio" list, reporting problems through `fail`. Returns the clips. */
function parseCardAudio(
  raw: unknown, question: string, mediaFiles: Set<string> | null, fail: (msg: string) => void
): FolderFileAudio[] {
  if (raw === undefined || (Array.isArray(raw) && raw.length === 0)) return [];
  if (!Array.isArray(raw)) { fail('"audio" must be a list.'); return []; }
  if (!mediaFiles) { fail("has audio, which needs a .tandemo.zip file with a media folder, not a .json file."); return []; }
  if (raw.length > MAX_AUDIO_PER_CARD) { fail(`has ${raw.length} audio clips. A card can have at most ${MAX_AUDIO_PER_CARD}.`); return []; }
  const lines = questionLines(question);
  const out: FolderFileAudio[] = [];
  for (const item of raw) {
    const a = item as Record<string, unknown> | null;
    const text = typeof a?.text === "string" ? a.text.trim() : "";
    const file = typeof a?.file === "string" ? a.file : "";
    if (!text) { fail('an audio clip has no "text".'); continue; }
    if (!lines.includes(text)) { fail(`audio “${text}” isn't a line of the question.`); continue; }
    if (!isSafeMediaName(file)) { fail(`audio “${text}” needs a "file" name ending in .mp3, .ogg, .m4a or .wav.`); continue; }
    if (!mediaFiles.has(file)) { fail(`audio file media/${file} isn't in the zip.`); continue; }
    out.push({ text, file });
  }
  return out;
}

/** The clip files a parsed file uses, each once. */
export function referencedMediaFiles(cards: FolderFileCard[]) {
  return [...new Set(cards.flatMap((c) => (c.audio ?? []).map((a) => a.file)))];
}

/** `name`, or "name (2)", "name (3)"… when a folder already has that name. */
export function uniqueFolderName(name: string, taken: string[]) {
  const names = new Set(taken);
  if (!names.has(name)) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!names.has(candidate)) return candidate;
  }
}

/** Splits `items` into groups of at most `size`. */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
