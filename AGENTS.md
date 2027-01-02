## Agent skills

### Decision, goal, and research skills

- `design-principles` (`.agents/skills/design-principles/SKILL.md`): durable product and architecture trade-off rules.
- `project-goals` (`.agents/skills/project-goals/SKILL.md`): measurable targets and hard subsystem gates.
- `empirical-research` (`.agents/skills/empirical-research/SKILL.md`): vet new ideas against principles and goals with a cheap falsifying check before coding.

### Issue tracker

Issues and specs live in GitHub Issues (`hawariakbarr/endpaper`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

### Verification rules

| Rule | Enforced by |
|---|---|
| Never ship scrollable Shelf Styles or viewport layout changes without proving real mouse-wheel scrolling (`window.scrollY > 0`) and clicking the bottom-most book with 20+ items across desktop and mobile (`375px`) | `tests/e2e/shelf-styles.spec.ts` (run against isolated `VERIFY_BASE_URL` via `npx playwright test tests/e2e/shelf-styles.spec.ts --project=desktop-chromium`) |
| Never ship Shelf Style changes without verifying `Carousel` scroll reset (`window.scrollY === 0`) and zero inner `.bookcase-row` scroll traps (`overflowY === "visible"`) | `tests/e2e/shelf-styles.spec.ts` |
| Never ship Bookcase layout changes without proving every spine stays strictly inside its `.arch-shelf-ledge` board (`left`, `right`, `bottom <= ledge.top`, `top >= prevLedge.bottom`) across `375px` to `1440px` | `tests/e2e/shelf-styles.spec.ts` |
| Never run plain `npm run build` on the VPS for local testing or verification without an immediate `ex-libris-mila.service` restart; always use `npm run build:verify` (`NEXT_DIST_DIR=.next-verify`) so live `.next` chunks are never deleted under the running production server | `next.config.ts` (`distDir`), `package.json` (`build:verify`), `.agents/skills/verify/scripts/verify-endpaper.mjs` |
