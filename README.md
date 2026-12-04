# pi footer-stats

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Release](https://img.shields.io/github/v/release/ssa17/pi-footer-stats)

Custom [pi](https://github.com/earendil-works/pi) footer: colored session stats, a tokens/second average, and a context-window progress bar.

```
~/workspace/apps/toolbox (main)
↑590  ↓2.4k  ↺ R97k  ✎ W1.0k  ◎ CH99.8%  ⚡257 tok/s  $0.058  ▄▁▁▁▁▁▁▁▁▁ 2.6%/1.0M (auto)   (omlx) Qwen4-35B-A3B-oQ4e-mtp • medium
```

## Install

```bash
pi install https://github.com/ssa17/pi-footer-stats
```

Pi clones the package and loads `extensions/` automatically. Run `/reload`
(or restart pi) to apply. Update later with `pi update --extensions`;
remove with `pi remove`. Pin a version with
`pi install git:github.com/ssa17/pi-footer-stats@v0.1.0`.

<details>
<summary>Manual / symlinked install (for development)</summary>

```bash
git clone https://github.com/ssa17/pi-footer-stats.git ~/workspace/apps/pi-footer-stats
mkdir -p ~/.pi/agent/extensions ~/.pi/agent/tests
ln -s ~/workspace/apps/pi-footer-stats/extensions/footer-stats.ts \
      ~/.pi/agent/extensions/footer-stats.ts
ln -s ~/workspace/apps/pi-footer-stats/tests/footer-stats.test.mjs \
      ~/.pi/agent/tests/footer-stats.test.mjs
```

Symlinks apply edits live — pi canonicalizes extension paths and aliases all
`@earendil-works/*` imports itself, so file location never matters.

</details>

## What you get

- **Cumulative session stats** — `↑` input, `↓` output, `↺ R` cache reads,
  `✎ W` cache writes, `$` cost, each in its own color
- **`◎ CH`** cache-hit rate, color-coded (green ≥90 / yellow ≥50 / gray)
- **`⚡` tokens/second** — session-average *generation* throughput (pure
  streaming time; reasoning tokens never double-counted)
- **Context bar** — `▄▁▁▁▁▁▁▁▁▁`, one cell per 1%, dim → yellow >70% →
  **bold red >90%** as auto-compact nears, with `(auto)` when enabled
- **Stable layout** — every indicator always shown (`0`/`—` placeholders),
  stats spread across the width, model + provider + thinking right-aligned,
  graceful truncation on narrow terminals

## Behavior & privacy

- One file, no dependencies beyond pi itself, no build step
- **Read-only**: session state and two settings files (user + project, for
  the `(auto)` flag). No network, no writes, no tools, no credentials
- **Degrades gracefully**: a render error (e.g. pi API drift on an untested
  version) collapses to one dim line instead of breaking the TUI
- Tested with **pi 1.8.0**; uses only public extension APIs

## Development

```bash
node ~/.pi/agent/tests/footer-stats.test.mjs
```

58 assertions (rate accuracy, lifecycle, totals, bar fill, color thresholds,
truncation, render guard); exits non-zero on failure. The suite respects
`PI_CODING_AGENT_DIR` and auto-resolves the active pi install.

## Releasing

1. Bump `version` in `package.json` (semver)
2. Add an entry to [CHANGELOG.md](CHANGELOG.md)
3. `git commit`, then `git tag vX.Y.Z && git push origin main --tags`
4. `gh release create vX.Y.Z` with notes from the changelog entry

## License

MIT — see [LICENSE](LICENSE). History in [CHANGELOG.md](CHANGELOG.md).