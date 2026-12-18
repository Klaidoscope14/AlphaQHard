"use client";

// What each model costs. Customers can set their own prices, for example for
// another provider or a negotiated rate.

import { useState } from "react";
import { useAdmin } from "@/components/Me";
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
const EMPTY = { provider: "hive", model: "", input: "", output: "", cached: "" };

export default function Prices() {
  const admin = useAdmin();
  const [data, reload, failed] = usePoll<Data>("/api/prices", 30_000);
  const { busy, error, run } = useAction();
  const [form, setForm] = useState(EMPTY);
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
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <Section label="Model prices" intro="USD per 1 million tokens. New calls use a changed price within a minute; past costs stay as they were.">
      <div className="card text-sm">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Model</th>
                <th className="!text-right">Input</th>
                <th className="!text-right">Output</th>
                <th className="!text-right">Cached input</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ provider, model, p }) => (
                <tr key={`${provider}/${model}`}>
                  <td className="break-all">
                    {model} <span className="text-muted">{PROVIDERS.find(([id]) => id === provider)?.[1] ?? provider}</span>{" "}
                    {isOwn(provider, model) && <Tag tone="lavender">Yours</Tag>}
                  </td>
                  <td className="!text-right">${p.input}</td>
                  <td className="!text-right">${p.output}</td>
                  <td className="!text-right">{p.cached_input === undefined ? "same" : `$${p.cached_input}`}</td>
                  <td className="!text-right whitespace-nowrap">
                    {admin && (
                      <button
                        className="underline"
                        onClick={() =>
                          setForm({ provider, model, input: String(p.input), output: String(p.output), cached: p.cached_input === undefined ? "" : String(p.cached_input) })
                        }
                      >
                        Edit
                      </button>
                    )}
                    {admin && isOwn(provider, model) && (
                      <button className="ml-3 text-red-ink underline" disabled={busy} onClick={() => put(provider, model, null)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {admin && (
          <form
            className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
            onSubmit={async (e) => {
              e.preventDefault();
              const price: Price = { input: Number(form.input), output: Number(form.output) };
              if (form.cached !== "") price.cached_input = Number(form.cached);
              if (await put(form.provider, form.model.trim(), price)) setForm(EMPTY);
            }}
          >
            <label>
              Provider
              <select className="field mt-1 block w-full" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                {PROVIDERS.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Model name
              <input className="field mt-1 block w-full" required maxLength={200} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </label>
            {number("input", "Input", true)}
            {number("output", "Output", true)}
            {number("cached", "Cached (optional)", false)}
            <div className="sm:col-span-2 lg:col-span-5">
              <button className="btn btn-main" disabled={busy}>
                Save price
              </button>
            </div>
          </form>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Section>
  );
}
