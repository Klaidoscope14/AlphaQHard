"use client";

// GPU servers as a list: the best value first, the rest by price. What the
// connected account cannot start is said once, above the list.

import { useState } from "react";
import { GpuLaunchButton } from "@/components/GpuLaunch";
import Pager from "@/components/Pager";
import { Tag } from "@/components/ui";
import { money } from "@/lib/format";
import { type GpuCard, type GpuLimits, fits, gpuAccess, largestModel, rankGpus } from "@/lib/gpus";
import { pageOf } from "@/lib/pages";
import { usePoll } from "@/lib/poll";

const PAGE = 8;
const gpuText = (c: GpuCard) =>
  `${c.gpus >= 1 ? `${c.gpus} ${c.gpus === 1 ? "GPU" : "GPUs"}` : `1/${Math.round(1 / c.gpus)} of a GPU`}${/\d/.test(c.gpu_memory) ? `, ${c.gpu_memory.replace(/ HBM.*/, "")}` : ""}`;

export default function GpuList({ cards, region, limits, quotaUrl, warning }: { cards: GpuCard[]; region: string; limits: GpuLimits | null; quotaUrl: string; warning: string }) {
  const [page, setPage] = useState(1);
  const [forecast] = usePoll<{ total?: { daily_rate_usd: number } }>("/api/costs/forecast", 60_000);
  const bill = forecast?.total ? forecast.total.daily_rate_usd * 30 : null;
  const access = gpuAccess(cards, limits);
  const ranked = rankGpus(cards, limits);
  const shown = pageOf(ranked, page, PAGE);
  const cheapest = Math.min(...ranked.filter((r) => r.recommended).map((r) => r.card.usd_per_month));
  return (
    <>
      <div className="mb-4 grid max-w-3xl gap-2 text-sm">
        {bill !== null && Number.isFinite(cheapest) && (
          <p>
            Your AI calls cost about <b>{money(bill)}</b> a month at the recent rate.{" "}
            {bill < cheapest
              ? `The cheapest server we recommend costs ${money(cheapest)}, so paying per call is cheaper for you now.`
              : `The cheapest server we recommend costs ${money(cheapest)}, so one could pay off if it can handle your calls.`}
          </p>
        )}
        <p className="text-muted">
          Recommended servers give you the most GPU memory for the money. Memory decides how large a model you can run. The rest are sorted by price.
          Prices are for {region}, with the server always on.
        </p>
        {access === false && (
          <p>
            Your AWS account cannot start GPU servers yet.{" "}
            <a href={quotaUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              Ask AWS for a higher limit
            </a>
          </p>
        )}
        {warning && <p className="text-warning">{warning}</p>}
      </div>
      {cards.length > 0 && (
        <div className="border-t border-border">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-2 pr-3 font-normal">Server</th>
                  <th className="py-2 pr-3 font-normal">GPU and memory</th>
                  <th className="py-2 pr-3 font-normal">Model size it can hold, about</th>
                  <th className="py-2 pr-3 text-right font-normal">An hour</th>
                  <th className="py-2 pr-3 text-right font-normal">A month</th>
                  {access && <th className="py-2 font-normal" aria-label="Start it" />}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {shown.items.map(({ card: c, recommended }) => {
                  const size = largestModel(c);
                  return (
                    <tr key={c.instance_type} className="border-t border-border">
                      <td className="py-3 pr-3">
                        <span className="mr-2 font-medium">{c.instance_type}</span>
                        {recommended && <Tag tone="mint">Recommended</Tag>}
                      </td>
                      <td className="py-3 pr-3">{gpuText(c)}</td>
                      <td className="py-3 pr-3">{size ? `${size} billion parameters` : "Not known"}</td>
                      <td className="py-3 pr-3 text-right">${c.usd_per_hour.toFixed(2)}</td>
                      <td className="py-3 pr-3 text-right">{money(c.usd_per_month)}</td>
                      {access && (
                        <td className="py-1 text-right">
                          {fits(c, limits) ? <GpuLaunchButton type={c.instance_type} usdPerHour={c.usd_per_hour} /> : <span className="text-xs text-muted">Over your limit</span>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={shown.page} size={PAGE} total={ranked.length} onPage={setPage} what="servers" />
          <p className="mt-2 text-xs text-muted">Model size: compressed to 4 bits, with a third of the memory kept free. A rule of thumb, not a test.</p>
        </div>
      )}
    </>
  );
}
