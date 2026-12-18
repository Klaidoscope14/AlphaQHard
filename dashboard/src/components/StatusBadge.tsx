// Status is always a word plus an icon, never colour alone (design-system.md).

import { CircleCheck, CircleStop, PauseCircle, TriangleAlert, Info, Activity, type LucideIcon } from "lucide-react";

export type Status = "normal" | "warning" | "holding" | "stopped" | "info" | "spike" | "learning";

const MAP: Record<Status, { label: string; icon: LucideIcon; cls: string }> = {
  normal: { label: "Normal", icon: CircleCheck, cls: "bg-success-subtle text-success" },
  warning: { label: "Warning", icon: TriangleAlert, cls: "bg-warning-subtle text-warning" },
  holding: { label: "On hold", icon: PauseCircle, cls: "bg-hold-subtle text-hold" },
  stopped: { label: "Stopped", icon: CircleStop, cls: "bg-critical-subtle text-critical" },
  info: { label: "Info", icon: Info, cls: "bg-info-subtle text-info" },
  spike: { label: "Spike", icon: Activity, cls: "bg-critical-subtle text-critical" },
  learning: { label: "Learning", icon: Info, cls: "bg-surface-muted text-muted" },
};

export default function StatusBadge({ status, label }: { status: Status; label?: string }) {
  const m = MAP[status];
  const Icon = m.icon;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${m.cls}`}>
      <Icon aria-hidden className="size-3.5" strokeWidth={2} />
      {label ?? m.label}
    </span>
  );
}
