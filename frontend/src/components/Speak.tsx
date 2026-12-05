// The 🔊 button that reads a line of a card aloud, and card text with one after each
// line that has a clip.
"use client";
import React, { useMemo, useState } from "react";
import type { Card } from "@/lib/api";
import { playClip, usePlayingClip } from "@/lib/audio";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/**
 * Plays one clip. It's a span with role="button", not a <button>, because it sits
 * inside the flip card, which is itself a button. Sized in em, so it follows the text
 * as FitText shrinks it; a larger invisible area around it makes it easy to tap.
 */
export function SpeakButton({ media, text, className }: { media: string; text: string; className?: string }) {
  const playing = usePlayingClip() === media;
  const [error, setError] = useState<string | null>(null);

  const play = (e: React.SyntheticEvent) => {
    // Don't flip the card, move the deck or grade it.
    e.preventDefault();
    e.stopPropagation();
    setError(null);
    playClip(media).catch((err: Error) => setError(err.message || "Couldn't play this clip."));
  };

  const label = `Play “${text}”`;
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={label}
      title={error ?? label}
      onClick={play}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") play(e); }}
      // Keep focus where it is (the Speedrun answer box).
      onMouseDown={(e) => e.preventDefault()}
      className={cx(
        "relative ml-[0.3em] inline-grid h-[1.1em] w-[1.1em] cursor-pointer place-items-center rounded-full align-[-0.18em] transition-colors",
        "before:absolute before:-inset-[0.35em] before:content-['']", // bigger tap target
        "hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-info",
        error ? "text-bad" : playing ? "text-info" : "text-muted hover:text-ink",
        className
      )}
    >
      <svg viewBox="0 0 24 24" className="h-[0.72em] w-[0.72em]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M18.5 5.5a9 9 0 0 1 0 13" className={playing ? "animate-pulse" : undefined} />
      </svg>
    </span>
  );
}

/** A card's question with a SpeakButton after each line that has a clip. Keeps the line breaks. */
export function QuestionText({ question, audio }: Pick<Card, "question" | "audio">) {
  const clips = new Map((audio ?? []).map((a) => [a.text, a.media]));
  const lines = question.split(/\r?\n/);
  return (
    <>
      {lines.map((line, i) => {
        const media = clips.get(line.trim());
        return (
          <React.Fragment key={i}>
            {line}
            {media && <SpeakButton media={media} text={line.trim()} />}
            {i < lines.length - 1 && "\n"}
          </React.Fragment>
        );
      })}
    </>
  );
}

/**
 * QuestionText for `card`, memoized on its question and clips. FitText refits whenever
 * its children change, so a new element on every render would refit every render.
 */
export function useQuestionText(card: Pick<Card, "question" | "audio"> | null | undefined) {
  const question = card?.question;
  const audio = card?.audio;
  return useMemo(() => (question === undefined ? null : <QuestionText question={question} audio={audio} />), [question, audio]);
}
