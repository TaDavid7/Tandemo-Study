"use client";
import { useState } from "react";
import { api, Folder } from "@/lib/api";
import { withRetries } from "@/lib/retry";
import { Button, Modal, Notice } from "@/components/ui";
import { useResetOnOpen } from "./useResetOnOpen";

/** POST /api/folders/:id/audio: one ~10-second piece of the work (backend/lib/cardAudio.js). */
type FolderAudioResult = {
  made: number; reused: number;
  cardsToDo: number; cardsDone: number; cardsLeft: number;
  stopped: { code: string; message: string } | null;
};

type AudioRun =
  | { step: "ready" }
  | { step: "running"; done: number; total: number; made: number; reused: number }
  | { step: "finished"; done: number; total: number; made: number; reused: number; stopped: string | null };

const clips = (n: number) => `${n} clip${n === 1 ? "" : "s"}`;

/**
 * Makes spoken audio for every card in the folder that's missing some. The server
 * works for about 10 seconds per request, so this keeps asking until it's done or
 * stops (at the daily limit, say), showing progress in between.
 */
export function AudioDialog({
  open, folder, missing, onClose, onFinished,
}: { open: boolean; folder: Folder; missing: number; onClose: () => void; onFinished: () => void }) {
  const [run, setRun] = useState<AudioRun>({ step: "ready" });
  useResetOnOpen(open, () => setRun({ step: "ready" }));
  const busy = run.step === "running";

  const start = async () => {
    let made = 0, reused = 0, total: number | null = null, done = 0, stalls = 0;
    let stopped: string | null = null;
    setRun({ step: "running", done, total: missing, made, reused });
    try {
      for (;;) {
        // Safe to retry: clips already made come from the cache.
        const r = await withRetries(() => api<FolderAudioResult>(`/api/folders/${folder._id}/audio`, "POST"));
        made += r.made;
        reused += r.reused;
        total ??= r.cardsToDo;
        done = Math.max(0, total - r.cardsLeft);
        setRun({ step: "running", done, total, made, reused });
        if (r.stopped) { stopped = r.stopped.message; break; }
        if (r.cardsLeft === 0) break;
        stalls = r.cardsDone === 0 ? stalls + 1 : 0;
        if (stalls >= 2) { stopped = "No progress was made. Try again in a minute."; break; }
      }
    } catch (err) {
      stopped = (err as Error).message;
    }
    setRun({ step: "finished", done, total: total ?? 0, made, reused, stopped });
    onFinished(); // reload the cards, with their new clips
  };

  const summary = (r: { made: number; reused: number }) =>
    `${clips(r.made)} made, ${r.reused} already existed.`;

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={`Generate audio for “${folder.name}”`}>
      {run.step === "ready" ? (
        <>
          <p className="text-sm text-muted">
            Reads each word on the question side aloud and saves the clip on the card, so a 🔊 button plays it while
            you study. A single kanji on the first line is skipped. Lines that already have audio are skipped, and
            words made before, in any folder, are reused. There&apos;s a daily limit on new clips.
          </p>
          <p className="mt-4 text-sm">
            {missing > 0
              ? `${missing} card${missing === 1 ? " has" : "s have"} words without audio.`
              : "Every card already has audio. Running it again checks for missing clips."}
          </p>
          <div className="flex justify-end gap-2 pt-6">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={start}>Generate audio</Button>
          </div>
        </>
      ) : (
        <div>
          <div className="mb-2 flex justify-between text-sm">
            <span className="font-medium">
              {run.step === "running" ? "Making audio…" : run.stopped ? "Stopped" : "Audio finished"}
            </span>
            <span className="tabular-nums text-muted">{run.done} / {run.total} cards</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-ink/10">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${run.step === "finished" && run.stopped ? "bg-bad" : "bg-good"}`}
              style={{ width: `${run.total ? (run.done / run.total) * 100 : 100}%` }}
            />
          </div>
          <div className="mt-4 min-h-10">
            {run.step === "running" && <p className="text-sm text-muted">{summary(run)}</p>}
            {run.step === "finished" && (run.stopped
              ? <Notice>{run.made + run.reused > 0 && `${summary(run)} Then it stopped: `}{run.stopped}</Notice>
              : <Notice tone="good">{run.total === 0 && run.made + run.reused === 0 ? "Every card already has audio." : summary(run)}</Notice>)}
          </div>
          <div className="flex justify-end pt-2">
            <Button onClick={onClose} disabled={busy}>{busy ? "Working…" : "Close"}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
