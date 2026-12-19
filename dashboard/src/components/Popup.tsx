"use client";

// A form over the page. It opens as soon as it is rendered; Escape, or the
// form's own Cancel button, calls onClose, and the parent stops rendering it.

import { type ReactNode, useEffect, useId, useRef } from "react";

export default function Popup({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={box}
      onClose={onClose}
      aria-labelledby={id}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto border border-border bg-surface p-6 text-foreground backdrop:bg-black/60"
    >
      <h2 id={id} className="mb-4 text-2xl font-medium">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
