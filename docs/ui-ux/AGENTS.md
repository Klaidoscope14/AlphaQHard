> The work described here is finished, and its status board (`progress.md`) was deleted on 19 Dec 2026. Kept as a record of how we worked.

# Agents: how we work together on the dashboard UI

Read this before you touch anything. It applies to every agent (and human) working on the UI/UX workstreams in [plan.md](plan.md). Live status lives in `progress.md`.

## 1. Ground rules

1. **Stay in your lane.** Edit only the files your workstream owns (section 4). Need a change elsewhere? Write a request in `progress.md` → *Requests* and keep going with something else.
2. **No backend changes.** Nothing outside `dashboard/` except files in `docs/ui-ux/`. Missing data or a broken API goes in `progress.md` → *Blockers*.
3. **This is a new Next.js (16.x).** APIs differ from what you may remember. Read the relevant guide in `dashboard/node_modules/next/dist/docs/` before writing routing, layout or data-fetching code (see `dashboard/AGENTS.md`).
4. **Use the design system.** Follow [design-system.md](design-system.md). Tokens and components from WS0 only: no raw hex, no one-off button styles, no emoji, icons from `lucide-react`. Load the `ui-ux-pro-max` skill before UI work and the `dataviz` skill before any chart.
5. **Never break the demo.** The demo story in `plan.md` §7 must keep working after every merge.
6. **Do not push, open PRs or merge into `master`.** The coordinator merges into `ui/ux-plan`; pushing is the user's call.
7. **Report honestly.** If you could not run or check something, say so in your log entry.

## 2. Roles

| Role | Who | Does |
|---|---|---|
| **Coordinator** | The main session (the user's own Claude session) | Assigns workstreams, owns `progress.md` structure, merges branches into `ui/ux-plan`, settles file conflicts, answers *Requests* |
| **Builder** | One agent per workstream (WS0–WS6) | Builds the screens in its workstream on its own branch |
| **Reviewer** | WS7 agent | Checks finished work against the definition of done and the demo checklist; files issues back as tasks, does not fix other workstreams' files |

## 3. Branches and worktrees

- Base branch: `ui/ux-plan` (created from `master`).
- One branch per workstream: `ui/ws<N>-<short-name>`, e.g. `ui/ws2-control`.
- One git worktree per builder, so agents never share a working folder.
- **WS0 goes first.** Other builders branch from `ui/ux-plan` *after* WS0 is merged into it.
- Before asking for a merge: rebase on the latest `ui/ux-plan`, then run `npm run lint` and `npm run build` in `dashboard/`.
- Commit messages: `ui(ws<N>): <what changed>`. Small commits, one concern each.

## 4. File ownership

Paths are relative to `dashboard/src/`. A file not listed belongs to the coordinator; ask first.

| WS | Owns (may create and edit) |
|---|---|
| WS0 Foundations | `app/globals.css`, `components/ui/**`, `lib/format.ts` (new: money, number, time formatters), `dashboard/package.json` and `package-lock.json` (all new dependencies go through WS0) |
| WS1 App shell | `app/layout.tsx`, `components/shell/**`, `components/AlertBar.tsx`, `components/HoldDialog.tsx` (new, the global hold dialog) |
| WS2 Control | `app/control/**`, `components/control/**`, `components/SpikeSettings.tsx` (until WS6 moves it to Settings) |
| WS3 Overview | `app/page.tsx`, `components/overview/**`, `components/SpikePanel.tsx`, `components/WhyPanel.tsx` |
| WS4 Connect | `app/connect/**`, `components/connect/**` |
| WS5 Optimise | `app/optimise/**`, `components/optimise/**` |
| WS6 New pages | `app/apps/**`, `app/requests/**`, `app/alerts/**`, `app/settings/**`, `components/pages/**` |
| WS7 Reviewer | Read-only on code; writes only to `progress.md` |

**Shared, read-only for builders** (change only through a *Request*): `lib/types.ts`, `lib/backend.ts`, `app/api/**`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`.

**Shared components between screens** (e.g. the switch-model card used by WS2 and WS3, or the hold card used by WS1 and WS2): the first owner listed in `plan.md` builds it in their folder and exports it; others import it. If two workstreams need the same new component, it moves to `components/ui/**` through a request to WS0.

## 5. Talking to each other: `progress.md`

`progress.md` is the only shared message board. Keep edits small so merges stay easy.

- **Your own row and your own log section only.** Each workstream has one row in the *Status board* and one heading under *Log*. Do not edit other workstreams' rows or sections.
- **Append, don't rewrite.** Add new log lines at the bottom of your section. Never delete someone else's line.
- **Requests and Blockers are shared lists:** add a line, never edit another agent's line. The coordinator marks them resolved.
- **On a merge conflict in `progress.md`:** keep both sides' lines.

### Status values
`todo` → `in progress` → `review` → `done`, or `blocked` (with a line in *Blockers*).

### Log line format
```
- 2026-12-19 14:05 · ws2 · in progress · Hold card done with countdown and +25/50/100% presets. Next: budgets drawer.
```

### Request format (asking another workstream or the coordinator)
```
- [ ] R3 · from ws3 → ws0 · Need a <Sparkline> in components/ui for the status strip. Blocking: no (using a placeholder).
```

### Blocker format
```
- [ ] B2 · ws4 · /api/connect/status returns 503 with make dev running. Tried: restarted dev stack. Needs: coordinator.
```

### Handoff note (when you move a task to `review`)
Add to your log: branch name, what changed, how to see it (route + steps), what you could not check.

## 6. Definition of done

Copied from `plan.md` §6; the reviewer checks every item:

- [ ] `npm run lint` and `npm run build` pass in `dashboard/`
- [ ] Light and dark mode; text contrast at least 4.5:1
- [ ] Usable at 375 px, no horizontal scroll
- [ ] Keyboard reachable, visible focus, dialogs trap and return focus
- [ ] Loading, empty and error states
- [ ] Status never by colour alone
- [ ] Tokens only, no raw hex; `lucide-react` icons, no emoji
- [ ] Checked against `make dev` (or the reason it wasn't, in the log)
- [ ] `progress.md` updated with a handoff note

## 7. Useful commands

Run from the repo root unless noted.

```bash
make dev            # whole stack: DynamoDB Local, services, dashboard on http://127.0.0.1:3000
make traffic        # 2 minutes of agent-like traffic (capped at $0.02) to fill the charts
cd dashboard && npm run lint
cd dashboard && npm run build
```

Windows note: the repo needs `git config core.longpaths true`. It is already set in this clone's config, which its worktrees share; set it again only in a fresh clone.
