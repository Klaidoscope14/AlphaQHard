# Public pages

Home (`/`), Product, How it works, Security and the 404 page. Anyone can open them; the dashboard starts at `/overview`, behind sign-in.

- **Look:** inspired by the structure of reflekt.agency: graphite and silver bands, very large condensed headlines, thin rules, small monospace labels. Text, drawings and the centrepiece are ours.
- **Type:** Archivo (condensed for headlines) and IBM Plex Mono for labels. **Accent:** one signal orange, for the limit, what needs attention and the closing band.
- **Centrepiece:** `SpendCounter.tsx`. The digits fill up to the limit line, then wait for Continue or Stop. It is labelled as an example.
- **Motion:** the counter, the strip of calls and the product panel. All stop when the visitor's system asks for less motion.
- **Files:** pages in `dashboard/src/app/(site)/`, parts and styles in `dashboard/src/components/site/`. Every style is under `.site`, so nothing leaks into the dashboard.
- **Pictures:** real dashboard screens with sample data. Retake them with `node scripts/site-shots.mjs` (steps at the top of that file) after the dashboard's look changes.
- **A new public page** must also be added to the matcher in `dashboard/src/proxy.ts`, or it asks for sign-in.

## Facts used

| Claim | Source |
|---|---|
| 51% cheaper on paper, 91% dearer on short questions, 51% less on a long document | `docs/cost-truth.md`, live calls to Hive on 18 Dec 2026 |
| The gateway adds about 0.7 ms | `docs/cost-truth.md`, our load test |
| Everything on the Security page | `docs/threat-model.md` |
