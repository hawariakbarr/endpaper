---
name: empirical-research
description: Empirically vet a new feature request, architectural idea, or optimization against Endpaper's design-principles and project-goals before writing production code. Load before committing to a non-trivial design or new subsystem.
---

Investigate a new ask or idea with primary evidence and a cheap falsifying check before writing production code. Load `design-principles` and `project-goals` before starting Step 1.

## Steps

### 1. Frame the claim and check principles
- Restate the user's ask in one concrete sentence using canonical terms from `GLOSSARY.md`.
- Check every priority rule and rejection criterion in `design-principles`.
- **Done when:** Every tension with `design-principles` is listed explicitly, or "no principle conflict" is stated with the specific rules checked.

### 2. Map to project goals and baseline numbers
- Identify which subsystem rows in `project-goals` the change touches.
- Measure the current baseline from the real codebase, SQLite DB schema, or live isolated run — never estimate from memory.
- **Done when:** At least one concrete before-number (latency, RAM, viewport width, test count, or failure mode) is recorded from a command output.

### 3. Inspect primary sources
- Read the exact owning files in `src/`, `docs/adr/`, and `tests/` rather than summaries.
- When evaluating a library, browser API, or external catalog, verify current behavior from Context7 docs, official specs, or live HTTP responses.
- **Done when:** Every factual assumption in the proposal cites a file path + line range, official doc, or command output.

### 4. Run the cheapest falsifying experiment
- Name the single riskiest assumption that would make the idea fail (for example: CSS stacking context, RAM spike on 3.6 GiB VPS, scroll trap with 30 books, **Ebook Source** rate limit, or SQLite lock contention).
- Prove or falsify it with the smallest runnable check: a targeted Vitest test, a one-off Node/Playwright measurement on an isolated port (`!= 3000`), or a throwaway prototype.
- **Done when:** Real command output proves the assumption holds or exposes the exact failure with numbers.

### 5. Emit a decision brief
Output one concise brief covering:
1. **Verdict:** `Proceed`, `Proceed with constraint`, or `Reject / Redesign`.
2. **Principle & goal check:** Exact rules and target metrics affected.
3. **Empirical evidence:** Measured baseline + falsifying experiment result.
4. **Smallest next slice:** Concrete implementation scope and the test that will prove it green.

## Guardrails

- Never run experiments against production port `3000` or `/opt/ex-libris-mila/.data/library.db`; use isolated `verify-endpaper.mjs` instances or in-memory SQLite.
- Never approve a proposal on intuition alone: if an assumption cannot be tested yet, mark it `UNVERIFIED` and state the exact check needed first.
