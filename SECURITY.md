# Security Policy

## Scope

`pi-footer-stats` is a **read-only** pi footer extension. By design it:

- reads session state (token usage, context size) and two settings files —
  user (`~/.pi/agent/settings.json`) and project (`.pi/settings.json`) —
  purely to render the footer
- performs **no network access**, **no writes**, **no tool calls**, and
  stores **no credentials**; nothing is persisted outside the pi process

Any change that would introduce network access, file writes, or credential
handling is considered a security regression and should be reported as one.

## Reporting a vulnerability

Please use GitHub's **private vulnerability reporting** for this repository
when available. Otherwise, open a public issue with minimal detail and ask
for a private contact channel.

Include wherever possible:

- pi version and `pi-footer-stats` version
- OS and terminal
- a minimal reproduction

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | ✅        |

Fixes are handled best-effort; there is no bug bounty.