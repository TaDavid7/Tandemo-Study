"use client";
import { FormEvent, useState } from "react";
import { api, authfetch, Folder } from "@/lib/api";
import {
  IMPORT_BATCH_SIZE, MAX_FILE_BYTES, MAX_IMPORT_CARDS, MAX_ZIP_BYTES, FolderFileCard,
  chunk, isZipName, parseFolderFile, referencedMediaFiles, uniqueFolderName,
} from "@/lib/folderFile";
import { withRetries } from "@/lib/retry";
import { Button, Field, Modal, Notice, inputClass } from "@/components/ui";
import { useResetOnOpen } from "./useResetOnOpen";

/** Uploads one clip from an import file (POST /api/media). Returns its id. */
async function uploadClip(blob: Blob, fileName: string, text: string): Promise<string> {
  const form = new FormData();
  form.append("file", blob, fileName);
  form.append("text", text);
  const res = await authfetch("/api/media", { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`media/${fileName}: ${data.error || `upload failed (${res.status})`}`);
    // A refused file (wrong type, too large) fails the same way every time.
    if (res.status >= 400 && res.status < 500) Object.assign(err, { noRetry: true });
    throw err;
  }
  return data._id as string;
}

type ImportState =
  | { step: "pick" }
  | {
      step: "ready"; fileName: string; cards: FolderFileCard[];
      /** Reads a clip out of the zip; null for a .json file. */
      readMedia: ((file: string) => Promise<Blob>) | null;
    }
  | { step: "importing"; phase: "audio" | "cards"; done: number; total: number }
  | { step: "done"; name: string; total: number; clips: number }
  /** name is null when it stopped before the new folder was made. */
  | { step: "failed"; name: string | null; done: number; total: number; message: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The message when a file would take a folder past MAX_IMPORT_CARDS. Nothing is imported. */
function overLimitMessage(folderName: string, have: number, adding: number) {
  const room = Math.max(0, MAX_IMPORT_CARDS - have);
  return (
    `“${folderName}” has ${have} card${have === 1 ? "" : "s"} and the file has ${adding}. ` +
    `Together that's ${have + adding}, over the ${MAX_IMPORT_CARDS}-card limit, so nothing was imported. ` +
    (room > 0
      ? `This folder has room for ${room} more card${room === 1 ? "" : "s"}. Use a smaller file, or import it as a new folder.`
      : "This folder is full. Import the file as a new folder instead.")
  );
}

/**
 * Reads a folder file (format in folderDetails.md): a .json, or a .tandemo.zip with
 * audio clips. Checks all of it first, uploads the clips the cards use, then sends the
 * cards IMPORT_BATCH_SIZE at a time rather than all at once. Without `into` the cards
 * go into a new folder; with it they're added to the end of that folder, as long as
 * the folder stays within MAX_IMPORT_CARDS.
 */
export function ImportFolderDialog({
  open, folderNames, into, onClose, onImported,
}: {
  open: boolean; folderNames: string[];
  /** Add to this folder, which has `count` cards, instead of making a new one. */
  into?: { folder: Folder; count: number };
  onClose: () => void; onImported: (f: Folder) => void;
}) {
  const [state, setState] = useState<ImportState>({ step: "pick" });
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  useResetOnOpen(open, () => { setState({ step: "pick" }); setName(""); setErrors([]); });

  const busy = state.step === "importing";
  // Whether the file's cards would take the folder past the limit; rejected before anything is sent.
  const tooMany = (adding: number) => (into && into.count + adding > MAX_IMPORT_CARDS ? overLimitMessage(into.folder.name, into.count, adding) : null);

  const readFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setErrors([]);
    const zip = isZipName(file.name) || /zip/.test(file.type);
    const limit = zip ? MAX_ZIP_BYTES : MAX_FILE_BYTES;
    if (file.size > limit) {
      setState({ step: "pick" });
      setErrors([`The file is larger than ${limit / 1024 / 1024} MB.`]);
      return;
    }
    const parsed = zip
      ? await (await import("@/lib/folderZip")).readFolderZip(file)
      : { ...parseFolderFile(await file.text(), file.name), readMedia: null };
    if (!parsed.ok) {
      setState({ step: "pick" });
      setErrors(parsed.errors);
      return;
    }
    const over = tooMany(parsed.cards.length);
    if (over) {
      setState({ step: "pick" });
      setErrors([over]);
      return;
    }
    setName(uniqueFolderName(parsed.name, folderNames));
    setState({ step: "ready", fileName: file.name, cards: parsed.cards, readMedia: parsed.readMedia });
  };

  const runImport = async (e: FormEvent) => {
    e.preventDefault();
    if (state.step !== "ready") return;
    const ready = state;
    const { cards, readMedia } = ready;
    const total = cards.length;
    setErrors([]);

    if (into) {
      const over = tooMany(total);
      if (over) { setState({ step: "pick" }); setErrors([over]); return; }
    }

    // 1. The clips, before the folder, so a failed upload leaves no half-made folder.
    // Uploads of the same bytes are stored once, so trying again costs nothing extra.
    const files = readMedia ? referencedMediaFiles(cards) : [];
    const mediaIds = new Map<string, string>();
    if (readMedia && files.length) {
      const textOf = new Map(cards.flatMap((c) => (c.audio ?? []).map((a) => [a.file, a.text] as const)));
      setState({ step: "importing", phase: "audio", done: 0, total: files.length });
      let failed = false; // uploads still running after one fails mustn't overwrite the error
      try {
        const { mapPool } = await import("@/lib/folderZip");
        await mapPool(files, 4, async (file) => {
          const blob = await readMedia(file);
          mediaIds.set(file, await withRetries(() => uploadClip(blob, file, textOf.get(file) ?? "")));
          if (!failed) setState({ step: "importing", phase: "audio", done: mediaIds.size, total: files.length });
        });
      } catch (err) {
        failed = true;
        setState({ step: "failed", name: into?.folder.name ?? null, done: 0, total, message: (err as Error).message });
        return;
      }
    }

    // 2. The folder.
    let folder: Folder;
    if (into) {
      folder = into.folder;
    } else {
      try {
        folder = await api<Folder>("/api/folders", "POST", { name: name.trim() });
      } catch (err) {
        const msg = (err as Error).message;
        setState(ready);
        setErrors([msg === "folder exists" ? "You already have a folder with that name. Choose another name." : msg]);
        return;
      }
    }

    // 3. The cards, with their clips' ids. Cards without clips are sent exactly as in version 1.
    const toSend = cards.map(({ question, answer, audio }) =>
      audio?.length
        ? { question, answer, audio: audio.map((a) => ({ text: a.text, media: mediaIds.get(a.file)! })) }
        : { question, answer }
    );
    let done = 0;
    setState({ step: "importing", phase: "cards", done, total });
    try {
      for (const batch of chunk(toSend, IMPORT_BATCH_SIZE)) {
        await withRetries(() => api("/api/flashcards/batch", "POST", { folderId: folder._id, cards: batch }));
        done += batch.length;
        setState({ step: "importing", phase: "cards", done, total });
      }
      setState({ step: "done", name: folder.name, total, clips: files.length });
    } catch (err) {
      setState({ step: "failed", name: folder.name, done, total, message: (err as Error).message });
    }
    // Show the folder, with whatever cards made it in.
    onImported(folder);
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={into ? `Import cards into “${into.folder.name}”` : "Import folder"}>
      {state.step === "importing" || state.step === "done" || state.step === "failed" ? (
        <div>
          <div className="mb-2 flex justify-between text-sm">
            <span className="font-medium">
              {state.step === "importing"
                ? state.phase === "audio" ? "Uploading audio…" : "Importing cards…"
                : state.step === "done" ? "Import finished" : "Import stopped"}
            </span>
            <span className="tabular-nums text-muted">
              {state.step === "done" ? state.total : state.done} / {state.total}
              {state.step === "importing" && state.phase === "audio" && " clips"}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-ink/10">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${state.step === "failed" ? "bg-bad" : "bg-good"}`}
              style={{ width: `${((state.step === "done" ? state.total : state.done) / state.total) * 100}%` }}
            />
          </div>
          <div className="mt-4 min-h-10">
            {state.step === "done" && (
              <Notice tone="good">
                Added {plural(state.total, "card")}{state.clips > 0 && ` with ${plural(state.clips, "audio clip")}`} to “{state.name}”.
              </Notice>
            )}
            {state.step === "failed" && (state.name === null ? (
              <Notice>Uploading the audio stopped, so nothing was imported: {state.message}</Notice>
            ) : (
              <Notice>
                Added {state.done} of {state.total} cards to “{state.name}”, then stopped: {state.message}
              </Notice>
            ))}
          </div>
          <div className="flex justify-end pt-2">
            <Button onClick={onClose} disabled={busy}>{busy ? "Importing…" : "Close"}</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={runImport}>
          <p className="mb-4 text-sm text-muted">
            {into ? (
              <>
                Choose a <code>.json</code> or <code>.tandemo.zip</code> folder file, such as one made with Export. Its
                cards are added after the{" "}
                {into.count} already here. A folder can reach {MAX_IMPORT_CARDS} cards this way,{" "}
                {into.count < MAX_IMPORT_CARDS
                  ? `so this file can add up to ${MAX_IMPORT_CARDS - into.count}.`
                  : "so this folder is full. Import the file as a new folder instead."}{" "}
                See <code>folderDetails.md</code> for the format.
              </>
            ) : (
              <>
                Choose a <code>.json</code> or <code>.tandemo.zip</code> folder file, such as one made with Export. It
                becomes a new folder with up to {MAX_IMPORT_CARDS} cards. A zip brings its audio clips along. See <code>folderDetails.md</code> for the format.
              </>
            )}
          </p>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); readFile(e.dataTransfer.files[0]); }}
            className={`flex h-32 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed transition ${
              dragging ? "border-info bg-info/5" : "border-line hover:border-muted"
            }`}
          >
            <input
              type="file"
              accept="application/json,.json,application/zip,.zip"
              className="sr-only"
              onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ""; }}
            />
            <span className="font-medium">{state.step === "ready" ? state.fileName : "Drop a folder file here"}</span>
            <span className="mt-1 text-sm text-muted">
              {state.step === "ready"
                ? [
                    plural(state.cards.length, "card"),
                    ...(state.readMedia ? [plural(referencedMediaFiles(state.cards).length, "audio clip")] : []),
                    "click to choose a different file",
                  ].join(" · ")
                : "or click to choose one"}
            </span>
          </label>

          {state.step === "ready" && (into ? (
            <p className="mt-4 text-sm">
              Adds {state.cards.length} card{state.cards.length === 1 ? "" : "s"}, for {into.count + state.cards.length} in
              this folder.
            </p>
          ) : (
            <div className="mt-4">
              <Field label="Folder name">
                <input value={name} onChange={(e) => setName(e.target.value)} required className={inputClass} />
              </Field>
            </div>
          ))}

          {errors.length > 0 && (
            <div className="mt-4">
              <Notice>
                {errors.length === 1 ? errors[0] : (
                  <span className="block">
                    The file can&apos;t be imported:
                    {errors.map((m) => <span key={m} className="mt-1 block">{m}</span>)}
                  </span>
                )}
              </Notice>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={state.step !== "ready" || (!into && !name.trim())}>Import</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
