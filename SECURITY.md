# Security Policy

## Scope

`pi-footer-stats` is a **read-only** pi footer extension. By design it:

- reads session state (token usage, context size) and three config files —
  user (`~/.pi/agent/settings.json`), project (`.pi/settings.json`), and its
  own state file (`~/.pi/agent/footer-stats-state.json`) — purely to render
  the footer and to remember `/footer` command changes
- performs **no network access**, **no tool calls**, and stores **no
  credentials**; the only file it writes is its own state file, written
  atomically inside the pi agent directory. Nothing else is persisted outside
  the pi process

Any change that would introduce network access, writes outside its own state
file, or credential handling is considered a security regression and should
be reported as one.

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