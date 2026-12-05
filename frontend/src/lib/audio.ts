// Playing a card's audio clips. Clips come from GET /api/media/:id, which needs the
// sign-in token, so an <audio src> can't load them directly: each clip is fetched
// with authfetch, kept as a blob URL, and played through one shared <audio> element.
"use client";
import { useSyncExternalStore } from "react";
import { authfetch, type Card } from "@/lib/api";

export type Clip = { url: string; blob: Blob; hash: string | null };

// Most clips kept in memory. A clip is a few KB, so this is a few MB at most.
const MAX_CLIPS = 300;

const loading = new Map<string, Promise<Clip>>();
// Clips that have finished loading, so a tap can start playback synchronously. Some
// browsers (iOS Safari) only allow play() inside the tap itself.
const ready = new Map<string, Clip>();

/** A clip's bytes from the server. `hash` comes from the ETag, which is the clip's hash. */
async function download(id: string) {
  const res = await authfetch(`/api/media/${id}`);
  if (!res.ok) throw new Error(res.status === 404 ? "This clip is gone." : `Couldn't load the clip (${res.status}).`);
  const blob = await res.blob();
  const etag = res.headers.get("etag");
  return { blob, hash: etag ? etag.replace(/^W\//, "").replace(/"/g, "") : null };
}

/** A clip's bytes and hash, from memory if it's loaded, without keeping it (for export). */
export async function fetchClip(id: string): Promise<Omit<Clip, "url">> {
  return ready.get(id) ?? download(id);
}

/** Fetches a clip once and keeps it. Rejects (and forgets it) when the request fails. */
export function loadClip(id: string): Promise<Clip> {
  let p = loading.get(id);
  if (!p) {
    p = (async () => {
      const { blob, hash } = await download(id);
      const clip = { url: URL.createObjectURL(blob), blob, hash };
      ready.set(id, clip);
      return clip;
    })();
    p.catch(() => loading.delete(id));
    loading.set(id, p);
    // Forget the oldest clip when there are too many.
    if (loading.size > MAX_CLIPS) {
      const oldest = loading.keys().next().value as string;
      const old = ready.get(oldest);
      if (old && current.id !== oldest) URL.revokeObjectURL(old.url);
      loading.delete(oldest);
      ready.delete(oldest);
    }
  }
  return p;
}

/** Starts loading every clip of these cards, so they play without a wait. */
export function preloadClips(...cards: (Pick<Card, "audio"> | null | undefined)[]) {
  for (const card of cards) for (const a of card?.audio ?? []) loadClip(a.media).catch(() => {});
}

/* ── Playback ── */

let audioEl: HTMLAudioElement | null = null;
let current: { id: string | null } = { id: null };
const listeners = new Set<() => void>();
const setPlaying = (id: string | null) => {
  current = { id };
  listeners.forEach((l) => l());
};

function player() {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.addEventListener("ended", () => setPlaying(null));
    // The pause event arrives after a newer play() may have started; only a real stop counts.
    audioEl.addEventListener("pause", () => { if (audioEl?.paused) setPlaying(null); });
  }
  return audioEl;
}

/** Plays a clip, stopping whatever was playing. Rejects with a readable error. */
export async function playClip(id: string) {
  const el = player();
  el.pause();
  const clip = ready.get(id) ?? (await loadClip(id));
  el.src = clip.url;
  setPlaying(id);
  try {
    await el.play();
  } catch (e) {
    setPlaying(null);
    // A newer playClip took over before this one started: not an error.
    if ((e as Error).name === "AbortError") return;
    throw e;
  }
}

/** The id of the clip playing now, or null. */
export function usePlayingClip() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => current.id,
    () => null
  );
}
