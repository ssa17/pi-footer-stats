/**
 * footer-stats — custom pi footer with colored, spread-out session stats.
 *
 * Line 1: cwd (dim, ~-relative) + git branch + session name
 * Line 2: session stats as colored segments, evenly spread across the width,
 *         with the model name right-aligned. All indicators are always shown;
 *         zero values render as 0 and truly unknown values as —:
 *           ↑ input    (violet)
 *           ↓ output   (green)
 *           ↺ R cache-read (muted)
 *           ✎ W cache-write (yellow)
 *           ◎ CH%       (green >=90, yellow >=50, muted below/unknown)
 *           ⚡ tok/s    (teal — session average generated throughput)
 *           $ cost     (blue)
 *           ▄▄▄▁▁▁▁▁▁▁▁ context bar + %  (dim; yellow >70%; bold red >90%, auto-compact nearing)
 *           "(auto)" suffix when automatic compaction is enabled
 * Line 3: any other extension statuses via ctx.ui.setStatus() (dim)
 *
 * Token rate: per assistant message, pi-ai's `message.durationMs` (monotonic,
 * measured inside pi-ai's AssistantMessageEventStream from stream creation to
 * `done`) is the primary time source, falling back to wall time between
 * message_start/message_end. The fallback matters because some providers/clients
 * deliver a buffered stream in one burst, collapsing the message_start→
 * message_end window to near-zero and inflating the rate. Generated tokens use
 * usage.output only — usage.reasoning is a subset of output per pi-ai's Usage
 * docs, so adding both would double-count thinking tokens. On session_start the
 * accumulator is reset and re-seeded from session entries (durationMs when
 * present, otherwise entry timestamps — approximate, includes queue/TTFT gaps).
 */

import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

// --- session token-rate accumulator -------------------------------------

let totalTokens = 0;
let totalMs = 0;
let turnStartMs: number | null = null;
let tuiRef: { requestRender(): void } | null = null;

// --- working-run timer -----------------------------------------------------
// One segment, two modes: while a run is active it shows the elapsed run
// time with the spinner glyph; while idle it shows the overall session time
// (wall clock since session_start) with a static glyph. agent_start opens a
// run, agent_settled is the final-idle signal (agent_end is not final, pi may
// retry or continue).
let runStartMs: number | null = null;
let sessionStartMs: number | null = null;
let runTimer: ReturnType<typeof setInterval> | null = null;
let sessionTimer: ReturnType<typeof setInterval> | null = null;

const stopRunTimer = (): void => {
	if (runTimer !== null) {
		clearInterval(runTimer);
		runTimer = null;
	}
};

const stopSessionTimer = (): void => {
	if (sessionTimer !== null) {
		clearInterval(sessionTimer);
		sessionTimer = null;
	}
};

// The session clock ticks once per second while the session is open; the
// fast run ticker takes over while a run is active.
const startSessionTimer = (): void => {
	stopSessionTimer();
	sessionTimer = setInterval(() => tuiRef?.requestRender(), 1000);
};

// Spinner frames for the working timer: the same braille "dots" frames pi-tui's
// own Loader component ships (DEFAULT_FRAMES in pi-tui/components/loader.js).
// Host-blessed: pi renders these everywhere it shows a spinner. All frames
// measure 1 column in pi-tui's visibleWidth. The bar steps every
// SPINNER_STEP_MS while a run is active; the duration text still changes
// once per second.
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SPINNER_IDLE = "·";
const SPINNER_STEP_MS = 100;

// Generated tokens = usage.output only. usage.reasoning is a subset of output
// (pi-ai Usage docs: "output already includes these tokens"), so summing both
// would double-count thinking tokens.
const generatedTokens = (usage: { output?: number } | undefined): number => usage?.output ?? 0;

const rateText = (): string | null => {
	if (totalMs <= 0 || totalTokens <= 0) return null;
	const rate = totalTokens / (totalMs / 1000);
	if (!Number.isFinite(rate) || rate <= 0) return null;
	return rate >= 100 ? `${Math.round(rate)}` : rate.toFixed(1);
};

// --- helpers --------------------------------------------------------------

const fmtTokens = (count: number): string => {
	if (count < 1000) return `${count}`;
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
};

const formatDuration = (ms: number): string => {
	const total = Math.max(0, Math.floor(ms / 1000));
	const sec = total % 60;
	const min = Math.floor(total / 60) % 60;
	const hr = Math.floor(total / 3600);
	const pad = (n: number): string => n.toString().padStart(2, "0");
	return hr > 0 ? `${hr}:${pad(min)}:${pad(sec)}` : `${min}:${pad(sec)}`;
};

const fmtCwd = (cwd: string, home: string | undefined): string => {
	if (!home) return cwd;
	const resolvedCwd = resolve(cwd);
	const resolvedHome = resolve(home);
	const rel = relative(resolvedHome, resolvedCwd);
	if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return cwd;
	if (rel === "") return "~";
	return `~${sep}${rel}`;
};

const sanitizeStatus = (text: string): string =>
	text
		.replace(/[\r\n\t]/g, " ")
		.replace(/ +/g, " ")
		.trim();

// Project settings override user settings for compaction (pi merges them).
// Returns undefined when the file is missing/unreadable or the key is absent.
const readCompactionEnabled = (path: string): boolean | undefined => {
	try {
		const settings = JSON.parse(readFileSync(path, "utf8"));
		const value = settings?.compaction?.enabled;
		return typeof value === "boolean" ? value : undefined;
	} catch {
		return undefined;
	}
};

const autoCompactEnabled = (cwd: string): boolean =>
	readCompactionEnabled(join(cwd, CONFIG_DIR_NAME, "settings.json")) ??
	readCompactionEnabled(join(getAgentDir(), "settings.json")) ??
	true;

interface UsageLike {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	cost?: { total?: number };
}

interface ScanResult {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	cacheHitRate: number | undefined;
}

const scanSession = (entries: readonly unknown[]): ScanResult => {
	const result: ScanResult = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		cost: 0,
		cacheHitRate: undefined,
	};
	for (const raw of entries) {
		const entry = raw as {
			type?: string;
			usage?: UsageLike;
			message?: { role?: string; usage?: UsageLike };
		};
		let usage: UsageLike | undefined;
		if (entry.type === "usage") usage = entry.usage;
		else if (entry.type === "message" && entry.message?.usage) {
			usage = entry.message.usage;
			if (entry.message.role === "assistant") {
				const promptTokens =
					(usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
				result.cacheHitRate =
					promptTokens > 0 ? ((usage.cacheRead ?? 0) / promptTokens) * 100 : undefined;
			}
		} else if (
			(entry.type === "branch_summary" || entry.type === "compaction") &&
			entry.usage
		) {
			usage = entry.usage;
		}
		if (!usage) continue;
		result.input += usage.input ?? 0;
		result.output += usage.output ?? 0;
		result.cacheRead += usage.cacheRead ?? 0;
		result.cacheWrite += usage.cacheWrite ?? 0;
		result.cost += usage.cost?.total ?? 0;
	}
	return result;
};

// --- extension ------------------------------------------------------------

export default function (pi: ExtensionAPI) {
	let ctxRef: ExtensionContext | null = null;
	let autoCompact = true;

	pi.on("session_start", async (_event, ctx) => {
		ctxRef = ctx;
		autoCompact = autoCompactEnabled(ctx.cwd);

		// Reset before seeding so rates never mix across sessions and seeding
		// stays idempotent if session_start fires more than once for one session.
		totalTokens = 0;
		totalMs = 0;
		turnStartMs = null;
		stopRunTimer();
		runStartMs = null;
		sessionStartMs = Date.now();
		startSessionTimer();

		// Seed the rate accumulator from session history. Entries written by
		// recent pi versions carry message.durationMs (exact); older entries fall
		// back to entry-timestamp gaps (approximate, includes queue/TTFT gaps).
		let prevTs: number | null = null;
		for (const raw of ctx.sessionManager.getEntries()) {
			const entry = raw as {
				type?: string;
				timestamp?: string;
				message?: { role?: string; usage?: UsageLike; durationMs?: number };
			};
			const ts = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
			if (entry.type === "message" && entry.message?.role === "assistant") {
				const tokens = generatedTokens(entry.message.usage);
				const durMs = entry.message.durationMs;
				if (typeof durMs === "number" && Number.isFinite(durMs) && durMs > 0) {
					if (tokens > 0) {
						totalTokens += tokens;
						totalMs += durMs;
					}
				} else if (tokens > 0 && !Number.isNaN(ts) && prevTs !== null && ts > prevTs) {
					totalTokens += tokens;
					totalMs += ts - prevTs;
				}
			}
			if (!Number.isNaN(ts)) prevTs = ts;
		}

		if (ctx.hasUI) {
			// The footer renders on every frame; scanning the whole session and
			// computing context usage is O(session). Cache both, keyed on the
			// things that actually change them (leaf, entry count, model) — the
			// same assumption the built-in footer's getSessionStats() cache uses.
			let scanCache: { key: string; stats: ScanResult; usage: ReturnType<ExtensionContext["getContextUsage"]> } | null = null;
			ctx.ui.setFooter((tui, theme, footerData) => {
				tuiRef = tui;
				const unsub = footerData.onBranchChange(() => tui.requestRender());
				const renderStats = (width: number): string[] => {
						const context = ctxRef;
						if (!context) return [""];

						// Line 1: cwd + branch + session name
						let pwd = fmtCwd(context.cwd, process.env.HOME || process.env.USERPROFILE);
						const branch = footerData.getGitBranch();
						if (branch) pwd += ` (${branch})`;
						const sessionName = context.sessionManager.getSessionName();
						if (sessionName) pwd += ` • ${sessionName}`;
						const pwdLine = truncateToWidth(
							theme.fg("dim", pwd),
							width,
							theme.fg("dim", "..."),
						);

						// Line 2: colored stat segments
						const entries = context.sessionManager.getEntries();
						const leafId = (context.sessionManager as { getLeafId?: () => string | null }).getLeafId?.() ?? "";
						const cacheKey = `${leafId}|${entries.length}|${context.model?.id ?? ""}|${context.model?.contextWindow ?? 0}`;
						if (!scanCache || scanCache.key !== cacheKey) {
							scanCache = { key: cacheKey, stats: scanSession(entries), usage: context.getContextUsage() };
						}
						const stats = scanCache.stats;
						const segs: string[] = [];
						// All indicators always shown; unknown values render as —
						segs.push(theme.fg("accent", `↑${fmtTokens(stats.input)}`));
						segs.push(theme.fg("success", `↓${fmtTokens(stats.output)}`));
						segs.push(theme.fg("muted", `↺ R${fmtTokens(stats.cacheRead)}`));
						segs.push(theme.fg("warning", `✎ W${fmtTokens(stats.cacheWrite)}`));
						if (stats.cacheHitRate !== undefined) {
							const color =
								stats.cacheHitRate >= 90 ? "success" : stats.cacheHitRate >= 50 ? "warning" : "muted";
							segs.push(theme.fg(color, `◎ CH${stats.cacheHitRate.toFixed(1)}%`));
						} else {
							segs.push(theme.fg("muted", "◎ CH—"));
						}
						const rate = rateText();
						segs.push(theme.fg("bashMode", rate ? `⚡${rate} tok/s` : "⚡ — tok/s"));
						// Timer: run time with the braille dots spinner while a run
						// is active; overall session time with a static glyph while
						// idle. Each mode has its own tick interval (fast / 1s).
						const running = runStartMs !== null;
						const elapsed = running
							? Date.now() - runStartMs
							: sessionStartMs !== null
								? Date.now() - sessionStartMs
								: 0;
						const glyph = running
							? SPINNER_FRAMES[Math.floor(elapsed / SPINNER_STEP_MS) % SPINNER_FRAMES.length]
							: SPINNER_IDLE;
						segs.push(theme.fg("accent", `${glyph} ${formatDuration(elapsed)}`));
						segs.push(theme.fg("mdLink", `$${stats.cost.toFixed(3)}`));

						// Context segment with auto-compact proximity coloring + mini bar
						const usage = scanCache.usage;
						const contextWindow = usage?.contextWindow ?? context.model?.contextWindow ?? 0;
						const percent = usage?.percent;
						let pctStr =
							percent === null || percent === undefined
								? `?/${fmtTokens(contextWindow)}`
								: `${percent.toFixed(1)}%/${fmtTokens(contextWindow)}`;
						if (autoCompact) pctStr += " (auto)";
						const percentValue = percent ?? 0;
						// 10-cell bar: one cell per 1% used, so it tracks the real percentage.
						// ▄ (half block) filled / ▁ (eighth block) empty keeps the bar short;
						// both are standard block elements (space-safe in most terminal fonts,
						// unlike ▰/▱). At least one filled cell when there is any usage.
						let filled = Math.round(percentValue / 10);
						if (percentValue > 0 && filled === 0) filled = 1;
						if (percent === null || percent === undefined) filled = 0;
						filled = Math.min(10, Math.max(0, filled));
						const bar = "▄".repeat(filled) + "▁".repeat(10 - filled);
						if (percentValue > 90) segs.push(theme.bold(theme.fg("error", `${bar} ${pctStr}`)));
						else if (percentValue > 70) segs.push(theme.fg("warning", `${bar} ${pctStr}`));
						else segs.push(theme.fg("dim", `${bar} ${pctStr}`));

						// Right side: provider + model + thinking level
						let rightSide = context.model?.id || "no-model";
						if (context.model?.reasoning) {
							const level = context.thinkingLevel || "off";
							rightSide =
								level === "off" ? `${rightSide} • thinking off` : `${rightSide} • ${level}`;
						}
						if (footerData.getAvailableProviderCount() > 1 && context.model) {
							rightSide = `(${context.model.provider}) ${rightSide}`;
						}
						rightSide = theme.fg("dim", rightSide);

						// Spread segments across available width (capped spacing), right-align model
						let statsLeft = segs.join(" ");
						if (visibleWidth(statsLeft) > width) {
							statsLeft = truncateToWidth(statsLeft, width, "...");
						}
						const statsWidth = visibleWidth(statsLeft);
						const rightWidth = visibleWidth(rightSide);
						let statsLine: string;
						if (statsWidth + 2 + rightWidth <= width) {
							const avail = width - rightWidth - 2;
							const extra = avail - statsWidth;
							const gaps = segs.length - 1;
							if (gaps > 0 && extra >= gaps) {
								const per = Math.min(6, Math.floor(extra / gaps));
								if (per > 0) statsLeft = segs.join(" ".repeat(per + 1));
							}
							const pad = " ".repeat(Math.max(0, width - visibleWidth(statsLeft) - rightWidth));
							statsLine = statsLeft + pad + rightSide;
						} else {
							const availRight = width - statsWidth - 2;
							if (availRight > 0) {
								const truncatedRight = truncateToWidth(rightSide, availRight, "");
								const pad = " ".repeat(
									Math.max(0, width - statsWidth - visibleWidth(truncatedRight)),
								);
								statsLine = statsLeft + pad + truncatedRight;
							} else {
								statsLine = statsLeft;
							}
						}

						const lines = [pwdLine, statsLine];

						// Line 3: other extension statuses
						const statuses = Array.from(footerData.getExtensionStatuses().entries())
							.sort(([a], [b]) => a.localeCompare(b))
							.map(([, text]) => sanitizeStatus(text))
							.filter((text) => text.length > 0);
						if (statuses.length > 0) {
							lines.push(
								truncateToWidth(
									theme.fg("dim", statuses.join(" ")),
									width,
									theme.fg("dim", "..."),
								),
							);
						}
						return lines;
				};
				return {
					dispose() {
						unsub();
						stopRunTimer();
						stopSessionTimer();
					},
					invalidate() {},
					render(width: number): string[] {
						try {
							return renderStats(width);
						} catch {
							// Never let a footer bug (e.g. pi API drift on an
							// untested version) break the TUI — degrade to one
							// dim line instead.
							return [theme.fg("dim", "footer-stats: render error")];
						}
					},
				};
			});
		}
	});

	pi.on("session_shutdown", async () => {
		// Clean slate for whatever comes next (new/resume/fork/reload/quit).
		totalTokens = 0;
		totalMs = 0;
		turnStartMs = null;
		stopRunTimer();
		stopSessionTimer();
		runStartMs = null;
		sessionStartMs = null;
		tuiRef = null;
		ctxRef = null;
	});

	pi.on("message_start", async (event) => {
		if ((event.message as { role?: string } | undefined)?.role === "assistant") {
			turnStartMs = Date.now();
		}
	});

	pi.on("message_end", async (event) => {
		const message = event.message as
			| { role?: string; usage?: UsageLike; durationMs?: number }
			| undefined;
		if (message?.role !== "assistant") return;
		// Prefer pi-ai's monotonic durationMs: some streams are delivered in one
		// burst after completion, collapsing the wall-time window between
		// message_start/message_end to near-zero (which would inflate the rate).
		const wallMs = turnStartMs === null ? 0 : Date.now() - turnStartMs;
		const durMs = message.durationMs;
		const elapsedMs =
			typeof durMs === "number" && Number.isFinite(durMs) && durMs > 0
				? durMs
				: wallMs;
		const tokens = generatedTokens(message.usage);
		turnStartMs = null;
		if (tokens > 0 && elapsedMs > 0) {
			totalTokens += tokens;
			totalMs += elapsedMs;
			tuiRef?.requestRender();
		}
	});

	// Timer: agent_start opens a run (fast ticker, run time shown);
	// agent_settled is the final-idle signal (agent_end is not final; pi may
	// retry or continue) and hands back to the 1s session clock. Both tickers
	// are torn down on shutdown/dispose.
	pi.on("agent_start", async () => {
		if (runStartMs === null) runStartMs = Date.now();
		stopSessionTimer();
		stopRunTimer();
		runTimer = setInterval(() => tuiRef?.requestRender(), SPINNER_STEP_MS);
		tuiRef?.requestRender();
	});

	pi.on("agent_settled", async () => {
		runStartMs = null;
		stopRunTimer();
		startSessionTimer();
		tuiRef?.requestRender();
	});
}