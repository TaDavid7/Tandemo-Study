// Version 2 folder files: a .nandemo.zip holding folder.json and media/<file> clips
// (folderDetails.md). The JSON inside is checked by parseFolderFile in folderFile.ts.
// Import this module with import() so JSZip only loads when a zip is used.
import JSZip from "jszip";
import type { Card } from "@/lib/api";
import { fetchClip } from "@/lib/audio";
import {
  AUDIO_TYPES, MAX_FILE_BYTES, MAX_MEDIA_BYTES, buildFolderFile, parseFolderFile, referencedMediaFiles,
  type FolderFileCard,
} from "@/lib/folderFile";

const MB = 1024 * 1024;

/** Runs `work` on every item, at most `limit` at a time. Stops at the first error. */
export async function mapPool<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await work(item);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** An entry's size once unzipped, read from the zip's directory before unzipping anything. */
const unzippedSize = (entry: JSZip.JSZipObject): number | undefined =>
  (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;

export type ZipImport =
  | { ok: true; name: string; cards: FolderFileCard[]; readMedia: (file: string) => Promise<Blob> }
  | { ok: false; errors: string[] };

/**
 * Opens a folder zip and checks all of it: folder.json, and that every clip it names
 * is in media/ and small enough. Clips are only unzipped later, by readMedia.
 */
export async function readFolderZip(file: File): Promise<ZipImport> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    return { ok: false, errors: ["The file is not a valid zip."] };
  }
  const entries = Object.values(zip.files).filter((e) => !e.dir);

  // folder.json at the top, or inside one folder (zipping a folder in Explorer or Finder adds one).
  const json = entries
    .filter((e) => /(^|\/)folder\.json$/.test(e.name) && e.name.split("/").length <= 2 && !e.name.startsWith("__MACOSX/"))
    .sort((a, b) => a.name.length - b.name.length)[0];
  if (!json) return { ok: false, errors: ["The zip has no folder.json."] };
  if ((unzippedSize(json) ?? 0) > MAX_FILE_BYTES) {
    return { ok: false, errors: [`folder.json is larger than ${MAX_FILE_BYTES / MB} MB.`] };
  }

  const mediaDir = `${json.name.slice(0, -"folder.json".length)}media/`;
  const media = new Map<string, JSZip.JSZipObject>();
  for (const e of entries) {
    const rest = e.name.startsWith(mediaDir) ? e.name.slice(mediaDir.length) : "";
    if (rest && !rest.includes("/")) media.set(rest, e);
  }

  const parsed = parseFolderFile(await json.async("string"), file.name, new Set(media.keys()));
  if (!parsed.ok) return parsed;

  const tooBig = referencedMediaFiles(parsed.cards).filter((f) => (unzippedSize(media.get(f)!) ?? 0) > MAX_MEDIA_BYTES);
  if (tooBig.length) {
    return { ok: false, errors: tooBig.slice(0, 5).map((f) => `media/${f} is larger than ${MAX_MEDIA_BYTES / MB} MB.`) };
  }

  const readMedia = async (name: string) => {
    const bytes = await media.get(name)!.async("uint8array");
    if (bytes.length > MAX_MEDIA_BYTES) throw new Error(`media/${name} is larger than ${MAX_MEDIA_BYTES / MB} MB.`);
    const ext = name.split(".").pop()!.toLowerCase();
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: AUDIO_TYPES[ext] });
  };
  return { ok: true, name: parsed.name, cards: parsed.cards, readMedia };
}

const EXTENSIONS: Record<string, string> = Object.fromEntries(Object.entries(AUDIO_TYPES).map(([ext, type]) => [type, ext]));

/**
 * A folder's export as a version 2 zip: folder.json plus each clip once, in media/,
 * named by its hash. `onProgress` gets the clips fetched so far.
 */
export async function buildFolderZip(name: string, cards: Card[], onProgress?: (done: number, total: number) => void) {
  const ids = [...new Set(cards.flatMap((c) => (c.audio ?? []).map((a) => a.media)))];
  const zip = new JSZip();
  const files = new Map<string, string>(); // media id -> file name
  const taken = new Set<string>();
  let done = 0;
  await mapPool(ids, 4, async (id) => {
    const clip = await fetchClip(id);
    const ext = EXTENSIONS[clip.blob.type.split(";")[0].trim()] ?? "mp3";
    const base = clip.hash ?? id;
    const fileName = taken.has(`${base}.${ext}`) ? `${base}-${id}.${ext}` : `${base}.${ext}`;
    taken.add(fileName);
    files.set(id, fileName);
    zip.file(`media/${fileName}`, clip.blob, { compression: "STORE" }); // MP3s don't compress
    onProgress?.(++done, ids.length);
  });
  zip.file("folder.json", buildFolderFile(name, cards, files), { compression: "DEFLATE" });
  return zip.generateAsync({ type: "blob", mimeType: "application/zip" });
}
