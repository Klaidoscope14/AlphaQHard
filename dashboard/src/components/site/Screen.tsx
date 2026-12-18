// Not marked "use client": server pages read this list too.
import Image from "next/image";
import control from "./shots/control.webp";
import optimise from "./shots/optimise.webp";
import overview from "./shots/overview.webp";

// Imported, so a new picture gets a new address and no old copy is shown.
const SHOTS = { overview, control, optimise };

export const SCREENS = [
  { id: "overview", name: "Observe", text: "Cost per app, version, model and conversation, seconds after each call.", alt: "The Overview page: spend today, the month-end forecast and cost per app" },
  { id: "control", name: "Control", text: "A budget per app. At the limit, new calls wait for your answer.", alt: "The Control page: budgets per app with how much of each is used" },
  { id: "optimise", name: "Optimise", text: "Try a cheaper model on a few live calls before you switch.", alt: "The Optimise page: savings ideas and cost tests" },
] as const;

export function Screen({ id, alt }: { id: keyof typeof SHOTS; alt: string }) {
  return (
    <div className="panel">
      <Image src={SHOTS[id]} alt={alt} sizes="(max-width: 900px) 100vw, 900px" />
    </div>
  );
}
