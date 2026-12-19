// Not marked "use client": server pages read this list too.
import Image from "next/image";
import control from "./shots/control.webp";
import optimise from "./shots/optimise.webp";
import overview from "./shots/overview.webp";

// Imported, so a new picture gets a new address and no old copy is shown.
export const SHOTS = { overview, control, optimise };

export const SCREENS = [
  { id: "overview", name: "Observe", text: "What each app, model and conversation costs, seconds after each call.", alt: "The Overview page: what needs attention, and how much of its budget each app has used" },
  { id: "control", name: "Control", text: "Set a budget. When it runs out, new calls wait for your answer.", alt: "The Control page, with a question open: an app used up its budget, so raise it or stop the calls" },
  { id: "optimise", name: "Optimise", text: "Try a cheaper model on real calls before you switch.", alt: "The Optimise page: savings ideas and cost tests" },
] as const;

export function Screen({ id, alt }: { id: keyof typeof SHOTS; alt: string }) {
  return (
    <div className="panel">
      <Image src={SHOTS[id]} alt={alt} sizes="(max-width: 900px) 100vw, 900px" />
    </div>
  );
}
