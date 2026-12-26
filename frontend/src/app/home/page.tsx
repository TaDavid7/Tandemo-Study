"use client";
import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api, Card, Folder, useCards, useClientValue, useFolders, useRequireAuth } from "@/lib/api";
import { Button, EASE_OUT, FlipCard, Kbd, Notice, Swipeable } from "@/components/ui";
import { useMobile } from "@/components/AppShell";
import { useQuestionText } from "@/components/Speak";
import { AudioDialog } from "@/components/decks/AudioDialog";
import { CardDialog } from "@/components/decks/CardDialog";
import { CardList } from "@/components/decks/CardList";
import { ConfirmDialog } from "@/components/decks/ConfirmDialog";
import { FolderSidebar } from "@/components/decks/FolderSidebar";
import { ImportFolderDialog } from "@/components/decks/ImportFolderDialog";
import { PdfDialog } from "@/components/decks/PdfDialog";
import { RenameDialog } from "@/components/decks/RenameDialog";
import { preloadClips } from "@/lib/audio";
import { needsAudio } from "@/lib/cardLines";
import { buildFolderFile, downloadFile, exportFileName } from "@/lib/folderFile";

/** See the deck's motion.div: its presence keeps every value of that animation in Motion's JS loop. */
const keepOpacityInJs = () => {};

/** Which way the deck last moved, and whether a swipe did it. */
type Move = { dir: number; swipe: boolean };

type Dialog =
  | { kind: "card"; card?: Card }
  | { kind: "pdf" }
  | { kind: "import" }
  | { kind: "importInto" }
  | { kind: "audio" }
  | { kind: "rename" }
  | { kind: "deleteFolder" }
  | { kind: "deleteCard"; card: Card }
  | null;

export default function DecksPage() {
  const signedIn = useRequireAuth();
  const { folders, setFolders, loading: foldersLoading } = useFolders();
  // The open folder: the one picked here, else the one open last time, else the first.
  // "" while folders load or after deleting the open one.
  const [pickedFolder, setFolderId] = useState("");
  const lastFolder = useClientValue(() => localStorage.getItem("lastFolder"), null);
  const hasFolder = (id: string | null) => !!id && folders.some((f) => f._id === id);
  const folderId = hasFolder(pickedFolder) ? pickedFolder : hasFolder(lastFolder) ? lastFolder! : folders[0]?._id ?? "";
  const { cards, setCards, reload, loading: cardsLoading } = useCards(folderId);
  // The current card and how the deck got there, kept together so callbacks can update
  // both from the previous value without depending on it (see openCard).
  const [pos, setPos] = useState<{ index: number; move: Move }>({ index: 0, move: { dir: 1, swipe: false } });
  const { index, move: direction } = pos;
  const [flipped, setFlipped] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  // Export: "" when idle, else what it's doing; and the last export's error.
  const [exporting, setExporting] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);
  const mobile = useMobile();

  const folder = folders.find((f) => f._id === folderId);

  // Remember the open folder for next time.
  useEffect(() => {
    if (folderId) localStorage.setItem("lastFolder", folderId);
  }, [folderId]);

  // A different folder starts at its first card, question side up.
  const [shownFolder, setShownFolder] = useState(folderId);
  if (folderId !== shownFolder) {
    setShownFolder(folderId);
    setPos((p) => ({ ...p, index: 0 }));
    setFlipped(false);
    setExportError(null);
  }

  // A folder whose cards have audio exports as a .tandemo.zip with the clips; otherwise as .json.
  const exportFolder = async () => {
    if (!folder || exporting) return;
    setExportError(null);
    if (!cards.some((c) => c.audio?.length)) {
      downloadFile(exportFileName(folder.name), buildFolderFile(folder.name, cards));
      return;
    }
    setExporting("Exporting…");
    try {
      const { buildFolderZip } = await import("@/lib/folderZip");
      const zip = await buildFolderZip(folder.name, cards, (done, total) => setExporting(`Exporting audio ${done} / ${total}…`));
      downloadFile(exportFileName(folder.name, true), zip);
    } catch (err) {
      setExportError(`Export failed: ${(err as Error).message}`);
    } finally {
      setExporting("");
    }
  };

  const go = (step: number, swipe = false) => {
    if (!cards.length) return;
    setFlipped(false);
    setPos((p) => ({ index: (p.index + step + cards.length) % cards.length, move: { dir: step, swipe } }));
  };

  // Stable callbacks, so the memoized sidebar and card list skip re-rendering when the deck moves.
  const openCard = useCallback((i: number) => {
    setPos((p) => ({ index: i, move: { dir: i > p.index ? 1 : -1, swipe: false } }));
    setFlipped(false);
  }, []);
  const editCard = useCallback((card: Card) => setDialog({ kind: "card", card }), []);
  const deleteCard = useCallback((card: Card) => setDialog({ kind: "deleteCard", card }), []);
  const folderCreated = useCallback((f: Folder) => {
    setFolders((all) => [...all, f]);
    setFolderId(f._id);
  }, [setFolders]);
  const openImport = useCallback(() => setDialog({ kind: "import" }), []);
  const cardUpdated = useCallback((c: Card) => setCards((all) => all.map((x) => (x._id === c._id ? c : x))), [setCards]);

  const current = cards[Math.min(index, cards.length - 1)];
  const front = useQuestionText(current);
  // Load this card's clips, and its neighbours', before they're needed.
  useEffect(() => {
    if (!cards.length) return;
    const at = Math.min(index, cards.length - 1);
    preloadClips(cards[at], cards[(at + 1) % cards.length], cards[(at - 1 + cards.length) % cards.length]);
  }, [cards, index]);

  // Keyboard: ← → to move, space to flip.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === " ") { e.preventDefault(); setFlipped((f) => !f); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!signedIn) return null;

  return (
    <div className="grid grid-cols-[15rem_1fr] gap-12 mobile:grid-cols-1 mobile:gap-6">
      <FolderSidebar
        folders={folders}
        loading={foldersLoading}
        selected={folderId}
        onSelect={setFolderId}
        onCreated={folderCreated}
        onImport={openImport}
      />

      <section className="min-w-0">
        {!folder ? (
          <EmptyState
            title={foldersLoading ? "Loading…" : "Create your first folder"}
            body={foldersLoading ? "" : "Folders hold a set of cards, like one subject or one chapter. Name one on the left to get started."}
          />
        ) : (
          <>
            <div className="mb-8 flex items-end justify-between gap-6 mobile:mb-6 mobile:flex-col mobile:items-stretch mobile:gap-4">
              <div className="min-w-0">
                <h1 className="truncate text-4xl font-bold tracking-tight mobile:text-3xl">{folder.name}</h1>
                <p className="mt-1.5 text-muted">
                  {cards.length} {cards.length === 1 ? "card" : "cards"}
                  <button onClick={() => setDialog({ kind: "rename" })} className="ml-4 underline-offset-4 hover:text-ink hover:underline">Rename</button>
                  <button
                    disabled={cardsLoading}
                    onClick={() => setDialog({ kind: "importInto" })}
                    className="ml-3 underline-offset-4 hover:text-ink hover:underline disabled:opacity-40"
                  >
                    Import cards
                  </button>
                  {cards.length > 0 && (
                    <button
                      disabled={cardsLoading || !!exporting}
                      onClick={exportFolder}
                      className="ml-3 underline-offset-4 hover:text-ink hover:underline disabled:opacity-40"
                    >
                      {exporting || "Export"}
                    </button>
                  )}
                  {cards.length > 0 && (
                    <button
                      disabled={cardsLoading}
                      onClick={() => setDialog({ kind: "audio" })}
                      className="ml-3 underline-offset-4 hover:text-ink hover:underline disabled:opacity-40"
                    >
                      Generate audio
                    </button>
                  )}
                  <button onClick={() => setDialog({ kind: "deleteFolder" })} className="ml-3 underline-offset-4 hover:text-bad hover:underline">Delete</button>
                </p>
                {exportError && <div className="mt-3"><Notice>{exportError}</Notice></div>}
              </div>
              <div className="flex shrink-0 gap-2 mobile:grid mobile:grid-cols-2">
                <Button variant="secondary" disabled onClick={() => setDialog({ kind: "pdf" })}>Import from PDF</Button>
                <Button onClick={() => setDialog({ kind: "card" })}>Add card</Button>
              </div>
            </div>

            {current ? (
              <>
                <div className="flex items-center gap-6">
                  <ArrowButton dir={-1} onClick={() => go(-1)} />
                  <div className="relative mx-auto h-[21.25rem] w-full max-w-[40rem] mobile:h-[17rem]">
                    {/* the rest of the deck peeking out behind the current card */}
                    {cards.length > 1 && <div className="absolute inset-0 translate-y-3 rotate-[1.5deg] rounded-xl border border-line bg-card/70" />}
                    {cards.length > 2 && <div className="absolute inset-0 translate-y-1.5 -rotate-1 rounded-xl border border-line bg-card/85" />}
                    <AnimatePresence mode="popLayout" custom={direction} initial={false}>
                      <motion.div
                        key={current._id}
                        custom={direction}
                        className="absolute inset-0"
                        variants={{
                          enter: ({ dir }: Move) => ({ x: dir * 80, opacity: 0, rotate: dir * 3 }),
                          center: { x: 0, opacity: 1, rotate: 0 },
                          // A swiped card is already flying off under the finger (see Swipeable), so it only fades.
                          exit: ({ dir, swipe }: Move) =>
                            swipe
                              ? { opacity: 0, transition: { duration: 0.25, ease: EASE_OUT } }
                              : { x: dir * -140, opacity: 0, rotate: dir * -6 },
                        }}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={{ type: "spring", stiffness: 380, damping: 34 }}
                        // Any onUpdate keeps Motion from running the opacity fade as a browser
                        // (WAAPI) animation. That fade fell out of step with the JS-driven x and
                        // rotate: when the old card finished leaving, both cards jumped back to
                        // their starting opacity for a frame, so every move ended in a flicker.
                        onUpdate={keepOpacityInJs}
                      >
                        <Swipeable enabled={mobile} onSwipe={(step) => go(step, true)}>
                          <FlipCard
                            className="h-full"
                            front={front}
                            back={current.answer}
                            flipped={flipped}
                            onFlip={() => setFlipped((f) => !f)}
                          />
                        </Swipeable>
                      </motion.div>
                    </AnimatePresence>
                  </div>
                  <ArrowButton dir={1} onClick={() => go(1)} />
                </div>

                <div className="mt-8 flex items-center justify-center gap-6 text-sm text-muted mobile:mt-6">
                  <span className="tabular-nums font-medium text-ink">{index + 1} / {cards.length}</span>
                  <span className="flex items-center gap-1.5 mobile:hidden"><Kbd>←</Kbd><Kbd>→</Kbd> move</span>
                  <span className="flex items-center gap-1.5 mobile:hidden"><Kbd>Space</Kbd> flip</span>
                  <span className="hidden mobile:inline">Swipe to move · tap to flip</span>
                </div>

                <CardList
                  cards={cards}
                  onOpen={openCard}
                  onEdit={editCard}
                  onDelete={deleteCard}
                  onUpdated={cardUpdated}
                />
              </>
            ) : (
              <EmptyState
                title="This folder is empty"
                body="Add cards one at a time, or import a PDF of your notes and cards will be written for you."
              >
                <div className="mt-6 flex justify-center gap-2">
                  <Button variant="secondary" disabled onClick={() => setDialog({ kind: "pdf" })}>Import from PDF</Button>
                  <Button onClick={() => setDialog({ kind: "card" })}>Add card</Button>
                </div>
              </EmptyState>
            )}
          </>
        )}
      </section>

      {/* ── Dialogs ── */}
      <CardDialog
        open={dialog?.kind === "card"}
        card={dialog?.kind === "card" ? dialog.card : undefined}
        folderId={folderId}
        onClose={() => setDialog(null)}
        onSaved={(saved, isNew) => {
          setCards((all) => (isNew ? [...all, saved] : all.map((c) => (c._id === saved._id ? saved : c))));
          if (isNew) { setPos({ index: cards.length, move: { dir: 1, swipe: false } }); setFlipped(false); }
        }}
      />
      <PdfDialog open={dialog?.kind === "pdf"} folderId={folderId} onClose={() => setDialog(null)} onImported={reload} />
      <ImportFolderDialog
        open={dialog?.kind === "import"}
        folderNames={folders.map((f) => f.name)}
        onClose={() => setDialog(null)}
        onImported={folderCreated}
      />
      {folder && (
        <ImportFolderDialog
          open={dialog?.kind === "importInto"}
          folderNames={folders.map((f) => f.name)}
          into={{ folder, count: cards.length }}
          onClose={() => setDialog(null)}
          onImported={reload}
        />
      )}
      {folder && (
        <AudioDialog
          open={dialog?.kind === "audio"}
          folder={folder}
          missing={cards.filter(needsAudio).length}
          onClose={() => setDialog(null)}
          onFinished={reload}
        />
      )}
      <RenameDialog
        open={dialog?.kind === "rename"}
        folder={folder}
        onClose={() => setDialog(null)}
        onSaved={(f) => setFolders((all) => all.map((x) => (x._id === f._id ? f : x)))}
      />
      <ConfirmDialog
        open={dialog?.kind === "deleteFolder"}
        title={`Delete “${folder?.name}”?`}
        body={`This deletes the folder and all ${cards.length} of its cards. This can't be undone.`}
        action="Delete folder"
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          await api(`/api/folders/${folderId}`, "DELETE");
          setFolders((all) => all.filter((f) => f._id !== folderId));
          setFolderId("");
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === "deleteCard"}
        title="Delete this card?"
        body={dialog?.kind === "deleteCard" ? dialog.card.question : ""}
        action="Delete card"
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          if (dialog?.kind !== "deleteCard") return;
          const id = dialog.card._id;
          await api(`/api/flashcards/${id}`, "DELETE");
          setCards((all) => all.filter((c) => c._id !== id));
          setPos((p) => ({ ...p, index: Math.max(0, Math.min(p.index, cards.length - 2)) }));
        }}
      />
    </div>
  );
}

/* ── Pieces ─────────────────────────────────────────────── */

function ArrowButton({ dir, onClick }: { dir: 1 | -1; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={dir === 1 ? "Next card" : "Previous card"}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-card text-muted transition hover:border-muted hover:text-ink active:scale-90 mobile:hidden"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2}>
        <path d={dir === 1 ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function EmptyState({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="index-card mx-auto mt-4 max-w-[40rem] rounded-xl border border-dashed border-line px-10 pb-12 pt-20 text-center mobile:px-6 mobile:pt-16"
    >
      <h2 className="font-card text-3xl">{title}</h2>
      {body && <p className="mx-auto mt-3 max-w-md text-muted">{body}</p>}
      {children}
    </motion.div>
  );
}
