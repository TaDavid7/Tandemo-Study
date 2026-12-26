"use client";
import { FormEvent, memo, useState } from "react";
import { motion } from "framer-motion";
import { api, Folder } from "@/lib/api";
import { Button, Notice, inputClass } from "@/components/ui";

// Memoized: its layoutId highlight makes Motion measure layout on every render.
export const FolderSidebar = memo(function FolderSidebar({
  folders, loading, selected, onSelect, onCreated, onImport,
}: {
  folders: Folder[]; loading: boolean; selected: string;
  onSelect: (id: string) => void; onCreated: (f: Folder) => void; onImport: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      onCreated(await api<Folder>("/api/folders", "POST", { name: name.trim() }));
      setName("");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const sorted = [...folders].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <aside className="sticky top-28 self-start mobile:static">
      <h2 className="mb-3 px-3 text-sm font-medium text-muted">Folders</h2>
      <ul className="space-y-0.5 mobile:-mx-4 mobile:flex mobile:gap-2 mobile:space-y-0 mobile:overflow-x-auto mobile:px-4 mobile:pb-1">
        {sorted.map((f) => (
          <li key={f._id} className="mobile:shrink-0">
            <button
              onClick={() => onSelect(f._id)}
              className={`relative w-full truncate rounded-lg px-3 py-2 text-left text-[15px] transition mobile:w-auto mobile:whitespace-nowrap mobile:border mobile:border-line ${
                f._id === selected ? "font-semibold" : "text-muted hover:bg-ink/5 hover:text-ink"
              }`}
            >
              {f._id === selected && (
                <motion.span
                  layoutId="folder-highlight"
                  className="absolute inset-0 rounded-lg bg-card shadow-sm ring-1 ring-line"
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                >
                  <span className="absolute inset-y-2 left-0 w-1 rounded-r bg-hl" />
                </motion.span>
              )}
              <span className="relative">{f.name}</span>
            </button>
          </li>
        ))}
        {!loading && !folders.length && <li className="px-3 py-2 text-sm text-muted">No folders yet.</li>}
      </ul>

      <form onSubmit={create} className="mt-5 flex gap-2 border-t border-line pt-5 mobile:mt-3 mobile:border-t-0 mobile:pt-0">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New folder" required className={`${inputClass} h-9 text-sm`} />
        <Button size="sm" variant="secondary" className="h-9" aria-label="Create folder">Add</Button>
      </form>
      {error && <div className="mt-2"><Notice>{error}</Notice></div>}
      <Button size="sm" variant="ghost" className="mt-2 w-full justify-start px-3" onClick={onImport}>
        Import folder…
      </Button>
    </aside>
  );
});
