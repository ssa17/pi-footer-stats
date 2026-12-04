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

- pi **tested with 1.8.0** (Node build). The extension uses only public
  extension APIs: `ctx.ui.setFooter`, `session_start`/`session_shutdown`/
  `message_start`/`message_end`, `ctx.getContextUsage`, `getAgentDir`,
  `CONFIG_DIR_NAME`.
- If pi changes an API on some version, the footer degrades gracefully:
  render errors collapse to a single dim `footer-stats: render error` line
  instead of breaking the TUI.
- The test suite respects `PI_CODING_AGENT_DIR` — set it if your pi config
  lives outside `~/.pi/agent`.

## Install on another machine

Symlinks are recommended so edits to the repo apply live (pi canonicalizes
extension paths and aliases all `@earendil-works/*` imports itself, so bare
specifiers resolve regardless of file location):

```bash
git clone https://github.com/ssa17/pi-footer-stats.git ~/workspace/apps/pi-footer-stats
mkdir -p ~/.pi/agent/extensions ~/.pi/agent/tests
ln -s ~/workspace/apps/pi-footer-stats/extensions/footer-stats.ts \
      ~/.pi/agent/extensions/footer-stats.ts
ln -s ~/workspace/apps/pi-footer-stats/tests/footer-stats.test.mjs \
      ~/.pi/agent/tests/footer-stats.test.mjs
```

(Or just copy the two files instead of symlinking — copying loses the live
edit link.)

Then restart pi, or run `/reload` inside a session.

## Verify

```bash
node ~/.pi/agent/tests/footer-stats.test.mjs
```

57 assertions covering rate accuracy (no reasoning double-counting), session
lifecycle, usage totals, context-bar fill, color thresholds, and layout
truncation. Exits non-zero on failure. The test resolves the active pi install
from `~/.pi/agent/install/current-version`, so it survives pi upgrades.

## Development

Edit `extensions/footer-stats.ts` here, run the test suite, then commit and
push. On machines using symlinks the change applies after `/reload`.

## Notes

- The tok/s metric measures pure generation time: `message_start` fires when
  provider response headers arrive, `message_end` when the stream finalizes.
  Resumed sessions seed the average from entry timestamps (approximate).
- Cumulative totals include all session branches (same behavior as the
  built-in footer).
- Context bar uses `▄`/`▁` block elements; some terminal fonts eat spaces
  around ambiguous-width glyphs like `▰▱`, which this avoids.