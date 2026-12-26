"use client";
import { FormEvent, useState } from "react";
import { api, Folder } from "@/lib/api";
import { Button, Modal, Notice, inputClass } from "@/components/ui";
import { useResetOnOpen } from "./useResetOnOpen";

export function RenameDialog({
  open, folder, onClose, onSaved,
}: { open: boolean; folder?: Folder; onClose: () => void; onSaved: (f: Folder) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useResetOnOpen(open, () => { setName(folder?.name ?? ""); setError(null); });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!folder) return;
    try {
      onSaved(await api<Folder>(`/api/folders/${folder._id}`, "PATCH", { name: name.trim() }));
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Rename folder">
      <form onSubmit={save} className="space-y-4">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required className={inputClass} />
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button>Rename</Button>
        </div>
      </form>
    </Modal>
  );
}
