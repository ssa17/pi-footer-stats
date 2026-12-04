## Summary

<!-- What does this PR change and why? Link the related issue or discussion. -->

## Validation

<!-- How did you verify it? Paste the test suite output
      (node tests/footer-stats.test.mjs), and attach a footer screenshot
      for UI changes. -->

## Checklist

- [ ] `node tests/footer-stats.test.mjs` passes — and new behavior has new assertions
- [ ] User-visible changes have a CHANGELOG.md entry under a new `## [X.Y.Z]` heading
- [ ] No new dependencies, no network, no writes, no tools (see SECURITY.md scope)
- [ ] Public pi extension APIs only — no pi-internal imports
- [ ] Render path still degrades gracefully on errors
- [ ] Terminal-glyph safety checked (no ambiguous-width glyphs adjacent to spaces)