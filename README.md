<p align="center">
  <b>pi footer-stats</b><br>
  Colored session stats, a tokens/second average, and a context-window progress bar for <a href="https://github.com/earendil-works/pi">pi</a>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License"></a>
  <a href="https://github.com/ssa17/pi-footer-stats/releases"><img src="https://img.shields.io/github/v/release/ssa17/pi-footer-stats" alt="Release"></a>
  <a href="https://github.com/ssa17/pi-footer-stats/actions/workflows/test.yml"><img src="https://github.com/ssa17/pi-footer-stats/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#behavior--privacy">Behavior &amp; privacy</a> ·
  <a href="#development">Development</a> ·
  <a href="#releasing">Releasing</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

![pi-footer-stats example footer](demo.svg)

```
~/workspace/apps/toolbox (main)
↑590  ↓2.4k  ↺ R97k  ✎ W1.0k  ◎ CH99.8%  ⚡257 tok/s  $0.058  ▄▁▁▁▁▁▁▁▁▁ 2.6%/1.0M (auto)   (omlx) Qwen4-35B-A3B-oQ4e-mtp • medium
```

## Install

**Requirement:** [pi](https://github.com/earendil-works/pi) installed — via
Homebrew (`brew install pi-coding-agent`), the managed installer, or npm.
That's it for the extension too: no npm login, no dependencies, no build step.

| Method | Command | Updates |
| --- | --- | --- |
| **npm (recommended)** | `pi install npm:pi-footer-stats` | automatic — pi checks the registry at startup; new changelog entries show under **Extension Updates** |
| git source | `pi install https://github.com/ssa17/pi-footer-stats` | `pi update --extensions` (tracks `main`; pin with `@v0.1.0`) |
| manual / symlink | [below](#manual--symlinked-install-for-development) | you manage it |

```bash
pi install npm:pi-footer-stats
```

Then `/reload` (or restart pi) and the footer replaces the built-in one.

- **Remove** — `pi remove npm:pi-footer-stats`
- **Pin a version** — `pi install npm:pi-footer-stats@0.1.0`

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

> **Why not Homebrew?** pi itself is brew-installable (`pi-coding-agent`),
> but extensions ride pi's own package system by design. A brew formula would
> have to write into `~/.pi/agent/extensions/` (outside Homebrew's Cellar),
> and the copy would be invisible to pi's package manager — no automatic
> updates, no **Extension Updates** changelog, no `pi remove`. We deliberately
> keep one install story (npm / git) instead of three.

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
- Security policy: [SECURITY.md](SECURITY.md)

## Development

```bash
node tests/footer-stats.test.mjs
```

58 assertions (rate accuracy, lifecycle, totals, bar fill, color thresholds,
truncation, render guard); exits non-zero on failure. The suite respects
`PI_CODING_AGENT_DIR`, resolves the pi runtime from the managed install or
npm's global root, and loads the extension relative to itself — so it works
from a checkout, an npm-installed package, or a symlinked agent dir.

See [CONTRIBUTING.md](CONTRIBUTING.md) for ground rules and dev setup.

## Releasing

One command does everything — test gate, changelog validation, version bump,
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
locally (the test gate needs it). If npm publish hits an interactive 2FA
prompt, the script finishes everything else and tells you the one command to
run in your terminal.

**Optional — CI publishing with provenance:** `.github/workflows/publish.yml`
publishes from GitHub Actions with an npm provenance attestation (trusted
publishing). One-time setup on npmjs.com: package → Settings → Trusted
Publisher → GitHub Actions (owner `ssa17`, repo `pi-footer-stats`, workflow
`publish.yml`). Until configured, local `npm run release` is the working path.

## Community

- 🐛 [Issues](https://github.com/ssa17/pi-footer-stats/issues) — bug reports and feature requests (templates provided)
- 💬 [Discussions](https://github.com/ssa17/pi-footer-stats/discussions) — questions and ideas
- 🔒 [Security policy](SECURITY.md)
- 🤝 [Contributing guide](CONTRIBUTING.md)

## License

MIT — see [LICENSE](LICENSE). History in [CHANGELOG.md](CHANGELOG.md).