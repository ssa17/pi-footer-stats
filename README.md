# pi footer-stats

Custom [pi](https://github.com/earendil-works/pi) footer extension: colored,
spread-out session stats with a tokens/second average and a context-window
progress bar.

```
~/workspace/apps/toolbox (main)
↑590  ↓2.4k  ↺ R97k  ✎ W1.0k  ◎ CH99.8%  ⚡257 tok/s  $0.058  ▄▁▁▁▁▁▁▁▁▁ 2.6%/1.0M (auto)   (omlx) Qwen4-35B-A3B-oQ4e-mtp • medium
```

- `↑` input tokens (violet), `↓` output tokens (green)
- `↺ R` cache reads, `✎ W` cache writes, `◎ CH` cache-hit rate (color-coded)
- `⚡` session-average generated tokens/second (teal)
- `$` cumulative session cost
- `▄▁▁▁▁▁▁▁▁▁` context bar (10 cells, 1% per cell) with percent —
  dim, yellow >70%, **bold red >90%** (auto-compact nearing), plus `(auto)`
  when automatic compaction is enabled
- Model name + provider + thinking level, right-aligned

All indicators are always shown; zero values render as `0` and unknown values
as `—`, so the layout is stable from the first frame.

## Install

```bash
pi install https://github.com/ssa17/pi-footer-stats
```

Pi clones the package and loads `extensions/` automatically. Update later with
`pi update --extensions`; remove with `pi remove`. Restart pi or run `/reload`
to apply.

### Alternative: manual / symlinked install

For development, or where you want edits to apply live:

```bash
git clone https://github.com/ssa17/pi-footer-stats.git ~/workspace/apps/pi-footer-stats
mkdir -p ~/.pi/agent/extensions ~/.pi/agent/tests
ln -s ~/workspace/apps/pi-footer-stats/extensions/footer-stats.ts \
      ~/.pi/agent/extensions/footer-stats.ts
ln -s ~/workspace/apps/pi-footer-stats/tests/footer-stats.test.mjs \
      ~/.pi/agent/tests/footer-stats.test.mjs
```

(pi canonicalizes extension paths and aliases all `@earendil-works/*` imports
itself, so symlinks and bare specifiers resolve regardless of file location.)

## Verify

```bash
node ~/.pi/agent/tests/footer-stats.test.mjs
```

58 assertions covering rate accuracy (no reasoning double-counting), session
lifecycle, usage totals, context-bar fill, color thresholds, layout
truncation, and graceful degradation. Exits non-zero on failure. The suite
resolves the active pi install from the agent dir (`install/current-version`,
newest-release fallback) and respects `PI_CODING_AGENT_DIR` for custom config
locations.

## Behavior & privacy

- One file, no dependencies beyond pi's own packages, no build step.
- **Read-only**: reads session state and two settings files (user + project,
  for the `(auto)` indicator). No network access, no writes, no tools, no
  credentials, nothing persisted outside the process.
- If pi changes an API on an untested version, the footer degrades gracefully:
  render errors collapse to a single dim `footer-stats: render error` line
  instead of breaking the TUI.

## Requirements

- pi **tested with 1.8.0** (Node build). Uses only public extension APIs:
  `ctx.ui.setFooter`, `session_start`/`session_shutdown`/`message_start`/
  `message_end`, `ctx.getContextUsage`, `getAgentDir`, `CONFIG_DIR_NAME`.

## Development

Edit `extensions/footer-stats.ts`, run the test suite, commit, push. On
machines using symlinks the change applies after `/reload`. Tag releases
(`v*`) so others can pin: `pi install git:github.com/ssa17/pi-footer-stats@v0.1.0`.

## Notes

- The tok/s metric measures pure generation time: `message_start` fires when
  provider response headers arrive, `message_end` when the stream finalizes.
  Generated tokens use `usage.output` only (pi-ai documents `reasoning` as a
  subset of `output`). Resumed sessions seed the average from entry timestamps
  (approximate).
- Cumulative totals include all session branches (same behavior as the
  built-in footer).
- The context bar uses `▄`/`▁` block elements; some terminal fonts eat spaces
  around ambiguous-width glyphs like `▰▱`, which this avoids.

## License

MIT — see [LICENSE](LICENSE).