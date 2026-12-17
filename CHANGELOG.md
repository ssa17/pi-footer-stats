# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.7] - 2026-12-17

### Fixed

- Session cost now distinguishes exact provider-reported totals from local
  estimates. Provider-reported costs (`totalFromProvider: true`, such as
  OpenRouter) render as `$x.xxx`; pi-ai estimates render as `≈$x.xxx` so a
  catalog-based calculation is never mistaken for billed spend.
- DeepSeek direct estimates apply the documented peak/off-peak API pricing
  (effective 2026-08-16 16:00 UTC): weekdays 01:00-04:00 and 06:00-10:00 UTC
  are peak, weekends and Chinese public holidays are off-peak all day, and
  off-peak rates are half peak. Uses versioned rates for `deepseek-flash`,
  `deepseek-v4-pro`, and legacy routed aliases plus the 2026-2027 State Council
  holiday calendar. Boundary-crossing requests, invalid timestamps, unknown
  models, catalog-price mismatches, and missing holiday years keep the peak
  estimate instead of guessing a discount. `/footer status` reports the policy
  and verification dates.

## [0.1.6] - 2026-12-10

### Added

- Dim `│` separators between stat groups, marking where one group ends and the
  next begins. Toggle with `"separator": false` in `footerStats` settings, the
  new `│ group separator` row in the `/footer` menu, or `/footer status`, which
  now reports the separator state.

## [0.1.5] - 2026-12-06

### Fixed

- `⚡` tok/s now measures live generation/decode time (excluding prompt
  prefill/TTFT and stalls) using `provider_stream_event` deltas (plus
  llama.cpp/Ollama server timings when present and `message_update` fallback),
  with burst guards, retry/reissue disambiguation, and `message.durationMs` /
  wall-clock fallback.
- Isolated per-session state inside the extension factory closure so concurrent
  in-process sessions (such as subagents) never overwrite or wipe the main
  session's rate, timer, or render handle.
- Hardened rendering and stats accounting: `getEntryCount()` fast-path cache
  check with `sessionId` in the cache key, non-finite usage sanitization,
  `try/catch` around provider stream chunk inspection, preserved `◎ CH` across
  0-prompt error entries, non-negative timer clamping with `unref()`, dropping
  `(provider)` before truncating model names on narrow terminals, legacy
  `message.timestamp` seeding, and immediate re-render on
  model/thinking/session-info/tree/compaction events.
- Corrected the context bar comment and README wording from 1% per cell to 10%
  per cell.

## [0.1.4] - 2026-12-04

### Added

- `footerStats` settings: one boolean per item (`input`, `output`,
  `cacheRead`, `cacheWrite`, `cacheHit`, `rate`, `timer`, `cost`,
  `context`) in user or project `settings.json`. Project overrides user;
  missing or malformed values fall back to showing everything. Lets a local
  model hide just what it never produces, e.g. `"cacheWrite": false`.
- `/footer` command: `status`, `hide`/`show <item>`, `timer <session|response>`,
  `theme <default|mono>`, and `reset`. Changes persist atomically to
  `footer-stats-state.json` in the agent dir and survive restarts; keys set in
  `settings.json` override the command.
- `timerMode` preference: `session` (cumulative working time, the default) or
  `response` (the current run while active, the last run once idle). `theme`
  preference: `default` palette or `mono`, which renders every stat in muted
  color with no bold accents.

### Changed

- The stats line groups related segments one space apart (tokens; cache
  reads, writes, and hit rate; throughput plus work time); only group
  boundaries spread across the width, so the row packs tighter and truncates
  later on narrow terminals.
- The run timer now renders as a braille dots spinner (`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`, the
  same frames pi-tui's own Loader ships, ~10 steps per second) instead of the
  word `working`. The segment counts cumulative session working time: while idle
  it freezes at the session total with a static `·`, so the number never
  moves while pi is at rest. All frames measure one column in
  `visibleWidth`, so layout math is unchanged. 106 assertions.

## [0.1.3] - 2026-12-04

### Added

- `working m:ss` run timer: elapsed time of the current agent run, ticking
  once per second while pi is generating and frozen at the final duration
  after the run settles (`agent_settled`, not `agent_end`, so pi retries and
  continuations don't reset it). Resets on new sessions; the render interval
  is stopped on settle and on `dispose`, so an idle footer never wakes the
  process.

## [0.1.2] - 2026-12-04

### Fixed

- `⚡` tok/s could be badly inflated when the provider's stream is delivered in
  one burst after completion (observed against omlx: a 720 ms generation
  produced an 8 ms `message_start`→`message_end` window, and a session averaged
  449 tok/s instead of the true ~94). The rate now uses pi-ai's monotonic
  `message.durationMs` as the primary time source, falling back to the
  wall-clock window for messages without it. Invalid values (non-finite,
  non-positive, non-numeric) fall back too, so they can never poison the
  accumulator). History seeding likewise prefers `durationMs` over
  entry-timestamp gaps. Regression suite extended with burst-delivery,
  missing-`message_start`, invalid-value, and mixed-seeding cases.

## [0.1.1] - 2026-12-04

### Changed

- Packaging: explicit `pi` manifest, `peerDependencies` for host-supplied
  packages (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`),
  normalized `repository.url`.
- README restructured for users (install options table, community section);
  maintainer documentation moved to CONTRIBUTING.md.
- `demo.svg` is now generated from the real footer component output
  (`scripts/make-demo.mjs`) and shipped in the package; the README references
  it by absolute URL so it renders on npmjs.com too.
- Clarified that `⚡` tokens/second is a per-session average, not a model
  benchmark.

### Added

- SECURITY.md security policy.
- CI running the regression suite on every push/PR; issue and pull-request
  templates; AGENTS.md for AI agents.
- Repository tooling (not part of the npm tarball): `scripts/release.mjs`
  one-command release flow, `scripts/make-demo.mjs` demo generator.

## [0.1.0] - 2026-12-04

Initial release.

### Added

- Custom pi footer via `ctx.ui.setFooter()`, replacing the built-in footer.
- Cumulative session stats as colored segments: `↑` input, `↓` output,
  `↺ R` cache reads, `✎ W` cache writes, `◎ CH` cache-hit rate
  (threshold-colored), `$` cumulative cost.
- `⚡` session-average generated tokens/second, measured as pure generation
  time between `message_start`/`message_end`. Uses `usage.output` only:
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