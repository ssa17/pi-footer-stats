# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-04

Initial release.

### Added

- Custom pi footer via `ctx.ui.setFooter()`, replacing the built-in footer.
- Cumulative session stats as colored segments: `↑` input, `↓` output,
  `↺ R` cache reads, `✎ W` cache writes, `◎ CH` cache-hit rate
  (threshold-colored), `$` cumulative cost.
- `⚡` session-average generated tokens/second, measured as pure generation
  time between `message_start`/`message_end`. Uses `usage.output` only —
  pi-ai documents `reasoning` as a subset of `output`, so thinking tokens
  are never double-counted. Resumed sessions seed the average from entry
  timestamps (approximate).
- Context-window bar: 10 cells (1% per cell) with proximity-to-auto-compact
  coloring (dim → yellow >70% → bold red >90%) and an `(auto)` indicator
  read from user + project compaction settings (project overrides user).
- Stable layout: all indicators always shown with `0`/`—` placeholders,
  segments spread across the width (capped spacing), model/provider/thinking
  right-aligned, graceful truncation on narrow terminals.
- Privacy-safe by design: read-only (session state + two settings files),
  no network, no writes, no tools, no credentials.
- Graceful degradation: render errors (e.g. pi API drift on an untested
  version) collapse to one dim line instead of breaking the TUI.
- 58-assertion regression suite (`tests/footer-stats.test.mjs`) covering rate
  accuracy, session lifecycle, usage totals, bar fill, color thresholds,
  layout truncation, and the render guard. Respects `PI_CODING_AGENT_DIR`
  and auto-resolves the active pi install.