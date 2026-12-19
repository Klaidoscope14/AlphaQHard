# Public pages

Home (`/`), Product, How it works, Security and the 404 page. Anyone can open them; the dashboard starts at `/overview`, behind sign-in.

- **The idea: one machine.** The gateway is drawn as a real meter: steel number wheels that count the cost, and an orange bar that stops them at the limit. Every page looks at the same machine from another place, so it is never decoration:

  | Where | What it shows |
  |---|---|
  | Home, top | The counter runs to its limit, the bar drops, and the visitor decides. A wheel can be spun with the mouse |
  | Home, while the page holds | The camera backs off: hundreds of meters, all running. Then every bar comes down at once |
  | Home, cost test | The four measured costs as stacks of discs. One disc is 1% of the old cost, so the heights are exact |
  | Product | The meter comes apart: wheels, bar, gears |
  | How it works | Calls pass under it and small orange numbers drop out. At the limit the calls queue |
  | Security | A steel case closes round it, with one window on the number |
  | 404 | The wheels read 04.04 |

- **Look:** graphite, silver and one signal orange (the limit). Giant words stand behind the machine, the copy in front. Archivo, which can change its width: letters widen near the pointer. IBM Plex Mono for labels.
- **Between pages** the bar comes down with the name of the next page. Not for keyboard users, for whom the page simply changes.
- **How it is built:** Three.js is the only library, loaded after the page is readable (about 150 KB compressed). Files in `dashboard/src/components/site/world/`:
  - `parts.ts` makes every shape, texture and light in code; there are no model or image files.
  - `shots.ts` says where the camera stands for each `data-stage` and scroll position. A stage with `play` runs by itself instead.
  - `machine.ts` moves and draws it, only while something changes and a stage is in view.
  - `Canvas.tsx` starts it; `signal.ts` is how the counter talks to it.
  - Scrolling stays the browser's own. `Motion.tsx` writes its progress into CSS variables and `site.css` does the rest.
- **Nobody is left out:** with reduced motion the machine is a still picture and nothing is held or overlaps. Without 3D the plain counter and bars show. Without scripts every page is complete.
- **Measured** on an Apple laptop, production build, 1440 by 900 at double sharpness: 60 frames a second through the heaviest scenes, slowest single frame 33 ms. It lowers its own sharpness if frames come late. Not measured on a real phone.
- **Guides used** (from ui-skills.com): build-awwwards-quality-sites, build-threejs-scroll-worlds, webgl-landing-steering, 3d-metal-material, webgl-3d-object, 3d-retina-resolution, threejs-performance, no-ai-design-slop, overdrive, better-typography, emil-design-eng, accessible-animation. Where they disagreed we kept it small: no GSAP and no smooth-scroll library.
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
