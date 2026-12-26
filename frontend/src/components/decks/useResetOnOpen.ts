"use client";
import { useState } from "react";

/**
 * Calls `reset` in the same render where `open` turns true. Resetting in an effect
 * instead lets the dialog paint one frame with the previous card's text first.
 */
export function useResetOnOpen(open: boolean, reset: () => void) {
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) reset();
  }
}
