"use client";
import { useState } from "react";
import { authfetch } from "@/lib/api";
import { Button, Modal, Notice } from "@/components/ui";
import { useResetOnOpen } from "./useResetOnOpen";

export function PdfDialog({
  open, folderId, onClose, onImported,
}: { open: boolean; folderId: string; onClose: () => void; onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);

  useResetOnOpen(open, () => { setFile(null); setStatus("idle"); setMessage(""); });

  const upload = async () => {
    if (!file) return;
    setStatus("loading");
    const form = new FormData();
    form.append("file", file);
    form.append("folderId", folderId);
    try {
      const res = await authfetch("/api/flashcards/import/pdf", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The PDF couldn't be imported.");
      const n = data.createdCount ?? data.cards?.length;
      setStatus("done");
      setMessage(n != null ? `Added ${n} card${n === 1 ? "" : "s"} to this folder.` : "Cards added to this folder.");
      onImported();
    } catch (err) {
      setStatus("error");
      setMessage((err as Error).message);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Import from PDF">
      <p className="mb-4 text-sm text-muted">Upload your notes and AI writes question-and-answer cards from them.</p>
      <label
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); setFile(e.dataTransfer.files[0] ?? null); }}
        className={`flex h-36 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed transition ${
          dragging ? "border-info bg-info/5" : "border-line hover:border-muted"
        }`}
      >
        <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <span className="font-medium">{file ? file.name : "Drop a PDF here"}</span>
        <span className="mt-1 text-sm text-muted">{file ? "Click to choose a different file" : "or click to choose one"}</span>
      </label>
      <div className="mt-4 min-h-10">{message && <Notice tone={status === "error" ? "bad" : "good"}>{message}</Notice>}</div>
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="ghost" onClick={onClose}>{status === "done" ? "Close" : "Cancel"}</Button>
        <Button onClick={upload} disabled={!file || status === "loading"}>
          {status === "loading" ? "Importing…" : "Import PDF"}
        </Button>
      </div>
    </Modal>
  );
}
