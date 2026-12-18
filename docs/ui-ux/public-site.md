# Public pages

Home (`/`), Product, How it works, Security and the 404 page. Anyone can open them; the dashboard starts at `/overview`, behind sign-in.

- **Look:** inspired by the structure of reflekt.agency: graphite and silver bands, very large condensed headlines, thin rules, small monospace labels. Text, drawings and the centrepiece are ours.
- **Type:** Archivo (condensed for headlines) and IBM Plex Mono for labels. **Accent:** one signal orange, for the limit, what needs attention and the closing band.
- **Centrepiece:** `SpendCounter.tsx`. The digits fill up to the limit line, then wait for Continue or Stop. It is labelled as an example.
- **Motion:** `Motion.tsx`, no library. It writes scroll progress into CSS variables, and `site.css` decides what moves. On the home page:
  - the digits climb in and lean away from the pointer;
  - the page holds while the counter's limit line grows into an orange wall, whose words light up one by one;
  - the strip of calls speeds up with the scrolling;
  - the product screen stands up, then the page holds while it goes through three screens;
  - the dear bar runs out last and furthest, and the set-up cards stack up.
  - On How it works, dots show calls and numbers on their way.
  - Ideas came from reflekt.agency (one thing grows into the next section) and the Awwwards winners Ethiack (a message played out while the page holds) and Premotio (letters that move one by one). The scenes are our own.
  - With reduced motion, or without scripts, every page is plain and complete: all motion rules sit under `html.motion`.
- **Words:** one plain sentence where one will do. Say what happens, not how good it is.
- **Files:** pages in `dashboard/src/app/(site)/`, parts and styles in `dashboard/src/components/site/`. Every style is under `.site`, so nothing leaks into the dashboard.
- **Pictures:** real dashboard screens with sample data. Retake them with `node scripts/site-shots.mjs` (steps at the top of that file) after the dashboard's look changes.
- **A new public page** must also be added to the matcher in `dashboard/src/proxy.ts`, or it asks for sign-in.

## Facts used

| Claim | Source |
|---|---|
| 51% cheaper on paper, 91% dearer on short questions, 51% less on a long document | `docs/cost-truth.md`, live calls to Hive on 18 Dec 2026 |
| The gateway adds about 0.7 ms | `docs/cost-truth.md`, our load test |
| Everything on the Security page | `docs/threat-model.md` |
