"use client";
import { FormEvent, useRef, useState } from "react";
import { api, Card } from "@/lib/api";
import { Button, Field, Modal, Notice, inputClass } from "@/components/ui";
import { useResetOnOpen } from "./useResetOnOpen";

// Same limit as the server (backend/routes/flashcards.js). Longer text shrinks to fit the card.
const MAX_CHARS = 500;

function CharCount({ text }: { text: string }) {
  const n = text.length;
  return (
    <span className={`block text-right text-xs tabular-nums ${n > MAX_CHARS ? "text-bad" : "text-muted"}`}>
      {n} / {MAX_CHARS} characters
    </span>
  );
}

export function CardDialog({
  open, card, folderId, onClose, onSaved,
}: {
  open: boolean; card?: Card; folderId: string;
  onClose: () => void; onSaved: (c: Card, isNew: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const [a, setA] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const questionRef = useRef<HTMLTextAreaElement>(null);

  useResetOnOpen(open, () => { setQ(card?.question ?? ""); setA(card?.answer ?? ""); setError(null); });

  const save = async (e: FormEvent, keepOpen = false) => {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = card
        ? await api<Card>(`/api/flashcards/${card._id}`, "PATCH", { question: q, answer: a })
        : await api<Card>("/api/flashcards", "POST", { question: q, answer: a, folder: folderId });
      onSaved(saved, !card);
      if (keepOpen) { setQ(""); setA(""); questionRef.current?.focus(); } else onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const area = `${inputClass} h-auto resize-none py-2.5`;
  const tooLong = q.length > MAX_CHARS || a.length > MAX_CHARS;

  return (
    <Modal open={open} onClose={onClose} title={card ? "Edit card" : "Add card"}>
      <form onSubmit={save} className="space-y-4">
        <Field label="Question">
          <textarea ref={questionRef} autoFocus rows={3} value={q} onChange={(e) => setQ(e.target.value)} required className={area} />
          <CharCount text={q} />
        </Field>
        <Field label="Answer">
          <textarea rows={3} value={a} onChange={(e) => setA(e.target.value)} required className={area} />
          <CharCount text={a} />
        </Field>
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          {!card && (
            <Button type="button" variant="secondary" disabled={saving || !q || !a || tooLong} onClick={(e) => save(e, true)}>
              Save and add another
            </Button>
          )}
          <Button disabled={saving || tooLong}>{card ? "Save changes" : "Save card"}</Button>
        </div>
      </form>
    </Modal>
  );
}
