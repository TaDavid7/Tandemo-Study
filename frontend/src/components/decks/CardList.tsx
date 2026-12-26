"use client";
import { memo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api, Card } from "@/lib/api";
import { needsAudio } from "@/lib/cardLines";
import { QuestionText } from "@/components/Speak";
import { Button, EASE_OUT, Panel } from "@/components/ui";

// Memoized and independent of the current card, so moving through the deck doesn't re-render every row.
export const CardList = memo(function CardList({
  cards, onOpen, onEdit, onDelete, onUpdated,
}: {
  cards: Card[];
  onOpen: (i: number) => void; onEdit: (c: Card) => void; onDelete: (c: Card) => void;
  onUpdated: (c: Card) => void;
}) {
  return (
    <div className="mt-16">
      <h2 className="mb-3 text-sm font-medium text-muted">All cards</h2>
      <Panel className="divide-y divide-line overflow-hidden">
        <AnimatePresence initial={false}>
          {cards.map((c, i) => (
            // The outer row only animates height and opacity; padding and the hover
            // color live on the inner row so CSS transitions never fight Motion.
            <motion.div
              key={c._id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="overflow-hidden"
            >
              <div
                className="group grid grid-cols-[2.5rem_1fr_1fr_auto] items-center gap-4 px-4 py-3 transition-colors hover:bg-ink/[0.03] mobile:grid-cols-[1.25rem_minmax(0,1fr)_auto] mobile:gap-x-3 mobile:gap-y-0.5 mobile:px-3"
              >
                <span className="text-sm tabular-nums text-muted mobile:row-span-2 mobile:self-start mobile:pt-0.5">{i + 1}</span>
                {/* The question's lines run together on one line here, each with its 🔊 if it has a clip. */}
                <button onClick={() => onOpen(i)} className="truncate text-left font-medium">
                  <QuestionText question={c.question} audio={c.audio} />
                </button>
                <button onClick={() => onOpen(i)} className="truncate text-left text-muted mobile:col-start-2 mobile:row-start-2 mobile:text-sm">{c.answer}</button>
                <span className="flex gap-1 opacity-60 transition-opacity group-hover:opacity-100 mobile:col-start-3 mobile:row-span-2 mobile:row-start-1 mobile:opacity-100">
                  {needsAudio(c) && <MakeAudioButton card={c} onUpdated={onUpdated} />}
                  <Button size="sm" variant="ghost" onClick={() => onEdit(c)}>Edit</Button>
                  <Button size="sm" variant="ghost" className="hover:text-bad" onClick={() => onDelete(c)}>Delete</Button>
                </span>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </Panel>
    </div>
  );
});

/** Makes the missing clips for one card (POST /api/flashcards/:id/audio). Shown in the card list. */
function MakeAudioButton({ card, onUpdated }: { card: Card; onUpdated: (c: Card) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      title={error ?? "Make spoken audio for this card's words"}
      className={error ? "text-bad hover:text-bad" : undefined}
      onClick={async () => {
        setBusy(true);
        setError(null);
        try {
          onUpdated((await api<{ card: Card }>(`/api/flashcards/${card._id}/audio`, "POST")).card);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Making…" : error ? "Audio failed" : "Audio"}
    </Button>
  );
}
