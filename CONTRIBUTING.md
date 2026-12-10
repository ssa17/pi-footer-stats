# Contributing

Thanks for your interest in improving **pi-footer-stats**!

## Ground rules

The extension is deliberately minimal. Before opening a PR, make sure your
change fits these invariants:

- **One file**: everything lives in `extensions/footer-stats.ts`
- **Public pi APIs only**: `ctx.ui.setFooter`, the `session_start` /
  `session_shutdown` / `message_start` / `message_end` events,
  `ctx.getContextUsage`, `getAgentDir`, `CONFIG_DIR_NAME`. Never import pi
  internals.
- **Read-only**: no network, no writes, no tool calls, no credentials
  (see [SECURITY.md](SECURITY.md)). Anything beyond that is out of scope.
- **Zero dependencies**: pi supplies the `@earendil-works/*` packages itself
  (declared in `peerDependencies`); never bundle or add them.
- **Degrades gracefully**: render errors must collapse to one dim line,
  never break the TUI.

## Dev setup

```bash
git clone https://github.com/ssa17/pi-footer-stats.git
cd pi-footer-stats

# Live-test in your pi (edits apply after /reload):
mkdir -p ~/.pi/agent/extensions ~/.pi/agent/tests
ln -s "$PWD/extensions/footer-stats.ts" ~/.pi/agent/extensions/footer-stats.ts
ln -s "$PWD/tests/footer-stats.test.mjs" ~/.pi/agent/tests/footer-stats.test.mjs
```

The test suite needs a pi installation somewhere resolvable: the managed
install under the agent dir (or `PI_CODING_AGENT_DIR`), or
`npm install -g @earendil-works/pi-coding-agent`.

## Testing

```bash
node tests/footer-stats.test.mjs
```

- **Required for every change**: the suite must pass before you commit
- Coverage: rate accuracy, session lifecycle, usage totals, bar fill, color
  thresholds, truncation, render guard
- New behavior needs new assertions. The suite drives the extension with mock
  `ctx` / `theme` / `footerData`, no TUI needed
- Keep it layout-agnostic: it must work from a checkout, an npm-installed
  package, and a symlinked agent dir alike

## Code notes

- TypeScript, loaded by pi's jiti, no build step, no typecheck tooling
- **Terminal glyphs**: prefer block elements (`▄ ▁ █ ░`) over ambiguous-width
  glyphs (`▰ ▱`): some terminal fonts eat the spaces around the latter
- Respect pi-tui's `visibleWidth` (ANSI-aware; `⚡` counts as 2 columns)
- Generated tokens = `usage.output` only: pi-ai documents `reasoning` as a
  subset of `output`; summing both double-counts

## Pull requests

- Fill in the PR template: validation means the test output, plus a footer
  screenshot for UI changes
- User-visible changes: add a CHANGELOG.md entry under a new `## [X.Y.Z]`
  heading (the release script reads it as the release notes)
- Maintainers cut releases with `npm run release`; contributors don't need
  to publish

## Releasing (maintainers)

One command does everything: test gate, changelog validation, version bump,
git tag + push, GitHub Release (notes extracted from the changelog section),
npm publish, and a wait for npm's validation to complete:

```bash
# add the CHANGELOG entry first (the script refuses to release without it):
#   ## [0.2.0] - YYYY-MM-DD
#   ### Added
#   - ...

npm run release 0.2.0        # or: npm run release patch|minor|major
npm run release 0.2.0 -- --dry-run   # preview the plan, change nothing
```

Requirements: `git`, `gh` (authenticated), `npm` (logged in), pi installed
locally (the test gate needs it).

npm auth is handled by the script itself. If npm is not logged in, it runs
`npm login` and continues after you confirm. If `npm publish` hits a
2FA/browser step, it opens the auth URL in your browser and waits for your
confirmation, then finishes on its own. This works headless too: when the
script runs without a TTY (for example an agent running it for you), it
runs npm under a pseudo-TTY, extracts the auth URL, and opens your browser;
you only confirm and the release completes. Net effect: `npm run release
patch` is one command end to end, and "release a patch" is a complete
instruction to an agent.

**Optional: CI publishing with provenance:** `.github/workflows/publish.yml`
publishes from GitHub Actions with an npm provenance attestation (trusted
publishing). One-time setup on npmjs.com: package → Settings → Trusted
Publisher → GitHub Actions (owner `ssa17`, repo `pi-footer-stats`, workflow
`publish.yml`). Until configured, local `npm run release` is the working path.

After publishing, regenerate the README visual if the footer changed:
`node scripts/make-demo.mjs`.

## Questions

Open a [Discussion](https://github.com/ssa17/pi-footer-stats/discussions) or
an [issue](https://github.com/ssa17/pi-footer-stats/issues).