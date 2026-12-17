<p align="center">
  <b>pi footer-stats</b><br>
  Colored session stats, tokens/second, a work timer, and a context-window
  progress bar for <a href="https://github.com/earendil-works/pi">pi</a>, all
  customizable with <code>/footer</code>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License"></a>
  <a href="https://github.com/ssa17/pi-footer-stats/releases"><img src="https://img.shields.io/github/v/release/ssa17/pi-footer-stats" alt="Release"></a>
  <a href="https://github.com/ssa17/pi-footer-stats/actions/workflows/test.yml"><img src="https://github.com/ssa17/pi-footer-stats/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#behavior--privacy">Behavior &amp; privacy</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

![pi-footer-stats example footer](https://raw.githubusercontent.com/ssa17/pi-footer-stats/main/demo.svg)

```
~/workspace/apps/toolbox (main)
↑10k ↓5.4k   │   ↺ R650k ✎ W0 ◎ CH98.5%   │   ⚡77.1 tok/s ⠋ 0:42   │   $0.000   │   ▄▁▁▁▁▁▁▁▁▁ 2.5%/1.0M (auto)   (omlx) Qwen4-35B-A3B-oQ4e-mtp • medium
```

## Install

**Requirement:** [pi](https://github.com/earendil-works/pi) installed, via
Homebrew (`brew install pi-coding-agent`), the managed installer, or npm.
That's it for the extension too: no npm login, no dependencies, no build step.

| Method | Command | Updates |
| --- | --- | --- |
| **npm (recommended)** | `pi install npm:pi-footer-stats` | automatic; pi checks the registry at startup; new changelog entries show under **Extension Updates** |
| git source | `pi install https://github.com/ssa17/pi-footer-stats` | `pi update --extensions` (tracks `main`; pin with `@v0.1.0`) |
| manual / symlink | see [CONTRIBUTING.md](CONTRIBUTING.md#dev-setup) | you manage it |

```bash
pi install npm:pi-footer-stats
```

Then `/reload` (or restart pi) and the footer replaces the built-in one.

- **Remove**: `pi remove npm:pi-footer-stats`
- **Pin a version**: `pi install npm:pi-footer-stats@0.1.0`

## What you get

- **Cumulative session stats**: `↑` input, `↓` output, `↺ R` cache reads,
  `✎ W` cache writes, `$` cost, each in its own color. Exact
  provider-reported cost renders as `$0.123`; local estimates render as
  `≈$0.123` (see [Cost accuracy](#cost-accuracy))
- **`◎ CH`** cache-hit rate, color-coded (green ≥90 / yellow ≥50 / gray)
- **`⚡` tokens/second**: average generation throughput **for the current
  session**, not a model benchmark: it reflects the model, hardware, and
  load of this session. Live turns measure generation/decode time (excluding
  prompt prefill/TTFT and stalls via stream delta timing, with burst
  protection and `durationMs` fallback; resumed sessions seed from
  `durationMs`); reasoning tokens never double-counted
- **Work timer**: `⠋ 0:42`: time the agent has spent working this session.
  While a run is active the braille dots spinner pi's own loaders use cycles
  (~10 steps/second) and the number includes the current run; when idle it
  freezes at the session total (`· 1:03`) and never ticks while at rest
- **Context bar**: `▄▁▁▁▁▁▁▁▁▁`, one cell per 10%, dim → yellow >70% →
  **bold red >90%** as auto-compact nears, with `(auto)` when enabled
- **Stable layout**: every enabled indicator always shown (`0`/`—`
  placeholders), related stats grouped (tokens; cache reads, writes, hit rate;
  throughput + work time) one space apart, group boundaries marked with a dim
  `│` separator (toggle with `"separator": false` or the /footer menu), only
  group boundaries spreading across the width, model + provider + thinking
  right-aligned, graceful truncation on narrow terminals

## Settings

Optional. Put a `footerStats` object in `settings.json` (user at
`~/.pi/agent/settings.json`, or project at `.pi/settings.json`; project wins)
with one boolean per item. Missing, malformed, or unreadable values fall back
to showing everything:

```json
{
  "footerStats": {
    "input": true,
    "output": true,
    "cacheRead": true,
    "cacheWrite": true,
    "cacheHit": true,
    "rate": true,
    "timer": true,
    "cost": true,
    "context": true,
    "timerMode": "session",
    "theme": "default",
    "separator": true
  }
}
```

Set an item to `false` to hide just that segment: a local model that never
writes cache can use `"cacheWrite": false` and keep `cacheRead`. `timerMode`
picks what the timer counts: `session` (cumulative working time) or `response`
(the current run while active, the last run once idle). `theme` picks `default`
(the color palette) or `mono` (every stat in muted color, no bold accents).
`separator` toggles the dim `│` between stat groups. Hiding items never changes
the math of the ones that remain. Changes apply on the next session start: run
`/reload` or restart pi.

## Commands

`/footer` with no arguments opens an interactive checkbox menu. Arrow keys move
between rows, space toggles the row under the cursor (`[x]`/`[ ]` per item,
cycling the value for timer mode and theme) and applies it immediately, so the
footer behind the menu updates live while it stays open. Enter or Escape closes;
nothing is discarded on close because every toggle persisted on the spot. All
changes are stored in `~/.pi/agent/footer-stats-state.json` and survive
restarts. The same actions work as arguments, for scripting or muscle memory:

```
/footer                  open the interactive menu
/footer status           list what is on, plus timer mode, theme, separator, and cost policy
/footer hide cost        hide the $ segment
/footer hide cacheWrite  hide just the cache-write segment
/footer show cost        bring it back
/footer timer response   timer counts the last run instead of the session total
/footer theme mono       render every stat in muted color
/footer reset            back to defaults
```

Keys set in `settings.json` override `/footer`; delete them there to hand
control back to the command.

### Cost accuracy

- **Exact** when the provider reports the billed amount in its response
  (`totalFromProvider: true`, as OpenRouter does). The footer shows it
  verbatim as `$0.123`.
- **Estimated** otherwise, shown as `≈$0.123`. pi-ai computes the estimate
  from token usage and its model catalog; the footer does not contact any
  provider. Estimates are not invoices, and a provider price change is only
  reflected after pi's catalog or this extension is updated.
- **DeepSeek direct** is adjusted for its peak/off-peak API pricing, which
  took effect at 2026-08-16 16:00 UTC. Weekdays 01:00-04:00 and 06:00-10:00 UTC
  are peak; weekends and Chinese public holidays are off-peak all day; off-peak
  rates are exactly half the peak rates. The footer re-prices DeepSeek direct
  messages from the official 2026-12-17 rate table for `deepseek-flash`,
  `deepseek-v4-pro`, and their retro-routed legacy aliases, using the official
  2026-2027 State Council holiday calendar. Requests crossing a peak boundary,
  unknown models, invalid timestamps, catalog-price mismatches, and weekdays in
  peak windows of a year without holiday data keep the stored peak-rate
  estimate rather than guessing a discount. `/footer status` reports the
  estimate policy and verification dates.
- **Other providers** are not schedule-adjusted by the footer; they show
  pi-ai's local estimate with `≈`. Provider-reported costs (OpenRouter) stay
  authoritative. Introductory or date-based provider pricing must be fixed in
  pi's model catalog.

## Behavior & privacy

- One file, no dependencies beyond pi itself, no build step
- **Read-only footprint**: reads session state and three config files (user
  settings, project settings, and its own state file); the only write is its
  own `footer-stats-state.json` in the agent dir, written atomically when you
  change preferences. No network, no tools, no credentials
- **Degrades gracefully**: a render error (e.g. pi API drift on an untested
  version) collapses to one dim line instead of breaking the TUI
- Tested with **pi 1.8.0**; uses only public extension APIs
- Security policy: [SECURITY.md](SECURITY.md)

## Development

Setup, ground rules, and the regression suite (which CI runs on every push)
live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Community

- 🐛 [Issues](https://github.com/ssa17/pi-footer-stats/issues), bug reports and feature requests (templates provided)
- 💬 [Discussions](https://github.com/ssa17/pi-footer-stats/discussions), questions and ideas
- 🔒 [Security policy](SECURITY.md)
- 🤝 [Contributing guide](CONTRIBUTING.md)

## License

MIT. See [LICENSE](LICENSE). History in [CHANGELOG.md](CHANGELOG.md).