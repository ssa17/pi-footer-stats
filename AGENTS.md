# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this is

A single-file [pi](https://github.com/earendil-works/pi) footer extension
(`extensions/footer-stats.ts`) plus a 106-assertion regression suite
(`tests/footer-stats.test.mjs`). Distributed via npm (`pi-footer-stats`) and
git; see README.md.

## Hard invariants

1. **One extension file, no build step, zero runtime dependencies.**
2. **Public pi extension APIs only** (`ctx.ui.setFooter`, lifecycle events,
   `ctx.getContextUsage`, `getAgentDir`, `CONFIG_DIR_NAME`) — never import pi
   internals.
3. **Read-only footprint** — no network, no tools, no credentials; the only
   write is its own atomic state file in the agent dir (SECURITY.md defines
   the scope).
4. **Graceful degradation** — the render path is wrapped in try/catch and must
   collapse to one dim line on error, never break the TUI.
5. **Test gate** — `node tests/footer-stats.test.mjs` must pass before
   commit; behavior changes require new assertions (exit code gates CI and
   the release script).
6. **Token math** — generated tokens = `usage.output` only; pi-ai documents
   `reasoning` as a subset of `output` (summing both double-counts).
7. **Glyph safety** — block elements (`▄▁█░`) and the braille dots spinner
   frames (`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`, the same set pi-tui's Loader ships) only;
   ambiguous-width glyphs (`▰▱`) lose adjacent spaces in some terminal fonts.
8. **Width math** — use pi-tui `visibleWidth` (ANSI-aware; `⚡` = 2 columns);
   never raw string length for layout.

## Layout

- `extensions/footer-stats.ts` — the extension (footer factory, rate
  accumulator, session scan cache)
- `tests/footer-stats.test.mjs` — self-contained regression suite; resolves
  the pi runtime from the agent dir, npm's global root, or
  `FOOTER_STATS_TEST_MODULES`, and loads the extension relative to itself
- `scripts/release.mjs` — one-command release (`npm run release <ver>`)
- `scripts/make-demo.mjs` — regenerates `demo.svg` from the real footer
  component output (pass a session JSONL for real numbers); rerun after
  footer changes
- `.github/workflows/test.yml` — CI runs the suite on push/PR

## Do not

- Add dependencies or bundle `@earendil-works/*` packages (host-provided via
  `peerDependencies`)
- Weaken the render guard, the test exit code, or the release script's gates
- Edit CHANGELOG headings for already-released versions (the release script
  extracts them as release notes)
- Change the `files` whitelist in package.json without reason — keep the npm
  tarball minimal

## Release flow

Maintainers only: add a CHANGELOG entry, then `npm run release <version>`
(git tag, GitHub Release, npm publish, validation wait). Contributors never
publish.