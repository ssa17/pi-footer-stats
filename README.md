# pi footer-stats

Custom pi footer extension: colored, spread-out session stats with a tokens/second
average and a context-window progress bar.

Replaces the built-in footer via `ctx.ui.setFooter()` and shows:

- `↑` input tokens (violet), `↓` output tokens (green)
- `↺ R` cache reads, `✎ W` cache writes, `◎ CH` cache-hit rate (color-coded)
- `⚡` session-average generated tokens/second (teal)
- `$` cumulative session cost
- `▄▄▄▁▁▁▁▁▁▁▁` context bar (10 cells, 1% per cell) with percent —
  dim, yellow >70%, bold red >90% (auto-compact nearing), plus `(auto)`
  when automatic compaction is enabled
- Model name + provider + thinking level, right-aligned

## Requirements

- pi (tested with 1.8.0; the extension uses only public extension APIs:
  `ctx.ui.setFooter`, `session_start`/`session_shutdown`/`message_start`/
  `message_end`, `ctx.getContextUsage`, `getAgentDir`, `CONFIG_DIR_NAME`)

## Install on another machine

1. Copy `extensions/footer-stats.ts` to `~/.pi/agent/extensions/`
   (create the directory if needed — it is auto-discovered).
2. Optionally copy `tests/footer-stats.test.mjs` to `~/.pi/agent/tests/`.
3. Restart pi, or run `/reload` inside a session.

## Verify

```bash
node ~/.pi/agent/tests/footer-stats.test.mjs
```

57 assertions covering rate accuracy (no reasoning double-counting), session
lifecycle, usage totals, context-bar fill, color thresholds, and layout
truncation. Exits non-zero on failure. The test resolves the active pi install
from `~/.pi/agent/install/current-version`, so it survives pi upgrades.

## Notes

- The tok/s metric measures pure generation time: `message_start` fires when
  provider response headers arrive, `message_end` when the stream finalizes.
  Resumed sessions seed the average from entry timestamps (approximate).
- Cumulative totals include all session branches (same behavior as the
  built-in footer).
- Context bar uses `▄`/`▁` block elements; some terminal fonts eat spaces
  around ambiguous-width glyphs like `▰▱`, which this avoids.