"use client";

// What each model costs. Customers can set their own prices, for example for
// another provider or a negotiated rate.

import { useEffect, useState } from "react";
import { useAdmin } from "@/components/Me";
import Popup from "@/components/Popup";
import { ErrorText, Section, Tag, Waiting } from "@/components/ui";
import { useAction, usePoll } from "@/lib/poll";
import { postJSON } from "@/lib/types";

type Price = { input: number; output: number; cached_input?: number };
type Data = { prices: Record<string, Record<string, Price>>; own: { provider: string; model: string }[] };

const PROVIDERS = [
  ["hive", "Hive"],
  ["openai", "OpenAI"],
  ["other", "Another provider"],
] as const;
const providerName = (id: string) => PROVIDERS.find(([p]) => p === id)?.[1] ?? id;
const dollars = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
const EMPTY = { provider: "hive", model: "", input: "", output: "", cached: "" };

export default function Prices() {
  const admin = useAdmin();
  const [data, reload, failed] = usePoll<Data>("/api/prices", 30_000);
  const { busy, error, run } = useAction();
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [known, setKnown] = useState(false); // changing a model that is in the list
  // "Add the price" on other pages brings the model along.
  useEffect(() => {
    const model = new URLSearchParams(window.location.search).get("price");
    if (!admin || model === null) return;
    const t = setTimeout(() => {
      window.history.replaceState(null, "", "/settings");
      setKnown(false);
      setForm({ ...EMPTY, model });
    }, 0);
    return () => clearTimeout(t);
  }, [admin]);
  if (!data) return <Waiting label="Prices" what="Model prices" failed={failed} />;
  const rows = Object.entries(data.prices)
    .flatMap(([provider, models]) => Object.entries(models).map(([model, p]) => ({ provider, model, p })))
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  const isOwn = (provider: string, model: string) => data.own.some((o) => o.provider === provider && o.model === model);
  const put = (provider: string, model: string, price: Price | null) =>
    run(async () => {
      await postJSON("/api/prices", { provider, model, price }, "PUT");
      await reload();
    });
  const number = (key: "input" | "output" | "cached", label: string, required: boolean) => (
    <label>
      {label}
      <input
        type="number"
        min={0}
        max={1000}
        step="any"
        required={required}
        className="field mt-1 block w-full"
        value={form?.[key] ?? ""}
        onChange={(e) => form && setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <Section
      label="Model prices"
      intro="What the AI provider charges, in dollars for 1 million tokens (about 750,000 words)."
      aside={
        admin && (
          <button
            className="btn"
            onClick={() => {
              setKnown(false);
              setForm(EMPTY);
            }}
          >
            Add a price
          </button>
        )
      }
    >
      <div className="panel px-5 py-3 text-sm">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Model</th>
                <th className="!text-right">Question</th>
                <th className="!text-right">Answer</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ provider, model, p }) => (
                <tr key={`${provider}/${model}`}>
                  <td className="break-all">
                    {model} <span className="text-muted">{providerName(provider)}</span>{" "}
                    {isOwn(provider, model) && <Tag tone="lavender">Set by you</Tag>}
                  </td>
                  <td className="!text-right">{dollars(p.input)}</td>
                  <td className="!text-right">{dollars(p.output)}</td>
                  <td className="!text-right whitespace-nowrap">
                    {admin && (
                      <button
                        className="min-h-10 underline underline-offset-4"
                        aria-label={`Change the price of ${model}`}
                        onClick={() => {
                          setKnown(true);
                          setForm({ provider, model, input: String(p.input), output: String(p.output), cached: p.cached_input === undefined ? "" : String(p.cached_input) });
                        }}
                      >
                        Change
                      </button>
                    )}
                    {admin && isOwn(provider, model) && (
                      <button className="ml-3 min-h-10 text-muted underline underline-offset-4 hover:text-critical" disabled={busy} onClick={() => put(provider, model, null)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && !form && <ErrorText>{error}</ErrorText>}
      </div>
      {admin && form && (
        <Popup title={known ? "Change a price" : "Add a price"} onClose={() => setForm(null)}>
          <form
            className="grid gap-5 text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              const price: Price = { input: Number(form.input), output: Number(form.output) };
              if (form.cached !== "") price.cached_input = Number(form.cached);
              if (await put(form.provider, form.model.trim(), price)) setForm(null);
            }}
          >
            {known ? (
              <p className="break-all">
                {form.model} <span className="text-muted">{providerName(form.provider)}</span>
              </p>
            ) : (
              <>
                <label>
                  Model name, as your app sends it
                  <input className="field mt-1 block w-full" required maxLength={200} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
                </label>
                <label>
                  AI provider
                  <select className="field mt-1 block w-full" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                    {PROVIDERS.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <p className="text-muted">Copy these from the provider&apos;s price page. They are dollars for 1 million tokens.</p>
            {number("input", "Question (input)", true)}
            {number("output", "Answer (output)", true)}
            {number("cached", "Repeated part of a question (cached input), if it is cheaper", false)}
            <p className="text-muted">New calls use this within a minute. Past costs stay as they were.</p>
            {error && <ErrorText>{error}</ErrorText>}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-main" disabled={busy}>
                Save
              </button>
              <button type="button" className="btn" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </form>
        </Popup>
      )}
    </Section>
  );
}
