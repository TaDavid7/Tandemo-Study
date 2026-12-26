"use client";
import { useState } from "react";
import { Button, Modal, Notice } from "@/components/ui";
import { useResetOnOpen } from "./useResetOnOpen";

export function ConfirmDialog({
  open, title, body, action, onClose, onConfirm,
}: {
  open: boolean; title: string; body: string; action: string;
  onClose: () => void; onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useResetOnOpen(open, () => setError(null));

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <p className="text-muted">{body}</p>
      {error && <div className="mt-4"><Notice>{error}</Notice></div>}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          className="bg-bad text-white hover:opacity-90"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try { await onConfirm(); onClose(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
          }}
        >
          {action}
        </Button>
      </div>
    </Modal>
  );
}
