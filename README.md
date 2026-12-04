<p align="center">
  <b>pi footer-stats</b><br>
  Colored session stats, a tokens/second average, and a context-window progress bar for <a href="https://github.com/earendil-works/pi">pi</a>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License"></a>
  <a href="https://github.com/ssa17/pi-footer-stats/releases"><img src="https://img.shields.io/github/v/release/ssa17/pi-footer-stats" alt="Release"></a>
  <a href="https://github.com/ssa17/pi-footer-stats/actions/workflows/test.yml"><img src="https://github.com/ssa17/pi-footer-stats/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="https://www.npmjs.com/package/pi-footer-stats"><img src="https://img.shields.io/npm/dm/pi-footer-stats" alt="npm downloads"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#behavior--privacy">Behavior &amp; privacy</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

![pi-footer-stats example footer](https://raw.githubusercontent.com/ssa17/pi-footer-stats/main/demo.svg)

```
~/workspace/apps/toolbox (main)
↑10k ↓5.4k   ↺ R650k ✎ W0 ◎ CH98.5%   ⚡77.1 tok/s ⠋ 0:42   $0.000   ▄▁▁▁▁▁▁▁▁▁ 2.5%/1.0M (auto)   (omlx) Qwen4-35B-A3B-oQ4e-mtp • medium
```

## Install

**Requirement:** [pi](https://github.com/earendil-works/pi) installed — via
Homebrew (`brew install pi-coding-agent`), the managed installer, or npm.
That's it for the extension too: no npm login, no dependencies, no build step.

| Method | Command | Updates |
| --- | --- | --- |
| **npm (recommended)** | `pi install npm:pi-footer-stats` | automatic — pi checks the registry at startup; new changelog entries show under **Extension Updates** |
| git source | `pi install https://github.com/ssa17/pi-footer-stats` | `pi update --extensions` (tracks `main`; pin with `@v0.1.0`) |
| manual / symlink | see [CONTRIBUTING.md](CONTRIBUTING.md#dev-setup) | you manage it |

```bash
pi install npm:pi-footer-stats
```

Then `/reload` (or restart pi) and the footer replaces the built-in one.

- **Remove** — `pi remove npm:pi-footer-stats`
- **Pin a version** — `pi install npm:pi-footer-stats@0.1.0`

## What you get

- **Cumulative session stats** — `↑` input, `↓` output, `↺ R` cache reads,
  `✎ W` cache writes, `$` cost, each in its own color
- **`◎ CH`** cache-hit rate, color-coded (green ≥90 / yellow ≥50 / gray)
- **`⚡` tokens/second** — average generation throughput **for the current
  session** — not a model benchmark: it reflects the model, hardware, and
  load of this session. Measured with pi's per-message monotonic timing
  (`durationMs`); reasoning tokens never double-counted
- **Work timer** — `⠋ 0:42`: time the agent has spent working this session.
  While a run is active the braille dots spinner pi's own loaders use cycles
  (~10 steps/second) and the number includes the current run; when idle it
  freezes at the session total (`· 1:03`) and never ticks while at rest
- **Context bar** — `▄▁▁▁▁▁▁▁▁▁`, one cell per 1%, dim → yellow >70% →
  **bold red >90%** as auto-compact nears, with `(auto)` when enabled
- **Stable layout** — every indicator always shown (`0`/`—` placeholders),
  related stats grouped (tokens; cache reads, writes, hit rate; throughput +
  work time) one space apart with only group boundaries spreading across the
  width, model + provider + thinking right-aligned, graceful truncation on
  narrow terminals

## Behavior & privacy

- One file, no dependencies beyond pi itself, no build step
- **Read-only**: session state and two settings files (user + project, for
  the `(auto)` flag). No network, no writes, no tools, no credentials
- **Degrades gracefully**: a render error (e.g. pi API drift on an untested
  version) collapses to one dim line instead of breaking the TUI
- Tested with **pi 1.8.0**; uses only public extension APIs
- Security policy: [SECURITY.md](SECURITY.md)

## Development

Setup, ground rules, and the regression suite (which CI runs on every push)
live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Community

- 🐛 [Issues](https://github.com/ssa17/pi-footer-stats/issues) — bug reports and feature requests (templates provided)
- 💬 [Discussions](https://github.com/ssa17/pi-footer-stats/discussions) — questions and ideas
- 🔒 [Security policy](SECURITY.md)
- 🤝 [Contributing guide](CONTRIBUTING.md)

## License

MIT — see [LICENSE](LICENSE). History in [CHANGELOG.md](CHANGELOG.md).