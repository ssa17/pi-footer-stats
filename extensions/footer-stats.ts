/**
 * footer-stats: custom pi footer with colored, spread-out session stats.
 *
 * Line 1: cwd (dim, ~-relative) + git branch + session name
 * Line 2: session stats as colored segments, evenly spread across the width,
 *         with the model name right-aligned. Group boundaries carry a dim │
 *         separator (toggleable via the `separator` setting). All indicators
 *         are always shown; zero values render as 0 and truly unknown values
 *         as a placeholder:
 *           ↑ input    (violet)
 *           ↓ output   (green)
 *           ↺ R cache-read (muted)
 *           ✎ W cache-write (yellow)
 *           ◎ CH%       (green >=90, yellow >=50, muted below/unknown)
 *           ⚡ tok/s    (teal: session average generated throughput)
 *           $ cost     (blue; ≈$ when the total includes a local estimate)
 *           ▄▄▄▁▁▁▁▁▁▁▁ context bar + %  (dim; yellow >70%; bold red >90%, auto-compact nearing)
 *           "(auto)" suffix when automatic compaction is enabled
 * Line 3: any other extension statuses via ctx.ui.setStatus() (dim)
 *
 * Cost: provider-reported totals (OpenRouter) are exact and render as `$x.xxx`;
 * pi-ai local estimates render as `≈$x.xxx`. DeepSeek direct estimates use its
 * peak/off-peak schedule (verified 2026-12-17; Chinese public holidays 2026-2027);
 * see the provider cost normalization section below for the safety rules.
 *
 * Token rate: live turns measure pure generation/decode time (excluding prompt
 * prefill/TTFT and stalls) from pi's `provider_stream_event` delta timestamps
 * (or server-reported decode timings when provided by llama.cpp/Ollama, or
 * `message_update` deltas when a provider does not emit raw stream events),
 * guarded against buffered single-burst delivery and falling back to pi-ai's
 * monotonic `message.durationMs` (stream creation to `done`) and finally wall
 * time between `message_start`/`message_end`. Generated tokens use usage.output
 * only, since usage.reasoning is a subset of output per pi-ai's Usage docs, so
 * adding both would double-count thinking tokens. On session_start the
 * accumulator is reset and re-seeded from session entries (durationMs when
 * present, otherwise request-start/entry timestamps).
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

// --- pure helpers & constants ---------------------------------------------

// Between stat groups: a dim vertical bar, visibleWidth-safe (1 column in
// every checked terminal font). Toggleable via the `separator` setting.
const GROUP_SEPARATOR = "│";

// Spinner frames for the working timer: the same braille "dots" frames pi-tui's
// own Loader component ships (DEFAULT_FRAMES in pi-tui/components/loader.js).
// Host-blessed: pi renders these everywhere it shows a spinner. All frames
// measure 1 column in pi-tui's visibleWidth. The bar steps every
// SPINNER_STEP_MS while a run is active; the duration text still changes
// once per second.
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SPINNER_IDLE = "·";
const SPINNER_STEP_MS = 100;

const safeNum = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

// Generated tokens = usage.output only. usage.reasoning is a subset of output
// (pi-ai Usage docs: "output already includes these tokens"), so summing both
// would double-count thinking tokens.
const generatedTokens = (usage: { output?: number } | undefined): number => safeNum(usage?.output);

const formatRate = (tokens: number, ms: number): string | null => {
	if (ms <= 0 || tokens <= 0) return null;
	const rate = tokens / (ms / 1000);
	if (!Number.isFinite(rate) || rate <= 0) return null;
	return rate >= 100 ? `${Math.round(rate)}` : rate.toFixed(1);
};

interface ChunkInfo {
	responseId?: string;
	isDelta: boolean;
	serverDecodeMs?: number;
}

const isNonEmptyString = (value: unknown): value is string =>
	typeof value === "string" && value.length > 0;

// Inspect raw provider stream events (before wrapper buffering like
// pi-omlx-picker's thinking hold) to detect actual generated token deltas,
// response IDs (for retry/reissue disambiguation), and server-reported decode
// timings when available (llama.cpp `timings.predicted_ms`, Ollama `eval_duration`).
const inspectProviderChunk = (data: unknown): ChunkInfo => {
	try {
		if (typeof data !== "object" || data === null) return { isDelta: false };
		const d = data as Record<string, unknown>;

		let serverDecodeMs: number | undefined;
		const timings = d.timings as { predicted_ms?: unknown } | undefined;
		if (
			typeof timings?.predicted_ms === "number" &&
			Number.isFinite(timings.predicted_ms) &&
			timings.predicted_ms > 0
		) {
			serverDecodeMs = timings.predicted_ms;
		} else if (
			typeof d.eval_duration === "number" &&
			Number.isFinite(d.eval_duration) &&
			d.eval_duration > 0
		) {
			serverDecodeMs = d.eval_duration / 1e6;
		}

		const msg = d.message as { id?: unknown } | undefined;
		const resp = d.response as { id?: unknown } | undefined;
		const responseId = isNonEmptyString(d.id)
			? d.id
			: isNonEmptyString(msg?.id)
				? msg.id
				: isNonEmptyString(resp?.id)
					? resp.id
					: undefined;

		let isDelta = false;
		if (Array.isArray(d.choices)) {
			const choice = d.choices[0] as { delta?: unknown } | undefined;
			const delta = choice?.delta as Record<string, unknown> | undefined;
			if (delta && typeof delta === "object") {
				isDelta =
					isNonEmptyString(delta.content) ||
					isNonEmptyString(delta.reasoning) ||
					isNonEmptyString(delta.reasoning_content) ||
					isNonEmptyString(delta.reasoning_text) ||
					isNonEmptyString(delta.reasoning_opaque) ||
					(Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) ||
					(Array.isArray(delta.reasoning_details) && delta.reasoning_details.length > 0);
			}
		} else if (d.type === "content_block_delta") {
			isDelta = true;
		} else if (typeof d.type === "string" && d.type.endsWith(".delta")) {
			isDelta = true;
		} else if (Array.isArray(d.candidates)) {
			const candidate = d.candidates[0] as { content?: { parts?: unknown } } | undefined;
			const parts = candidate?.content?.parts;
			if (Array.isArray(parts)) {
				isDelta = parts.some((part) => {
					if (typeof part !== "object" || part === null) return false;
					const p = part as { text?: unknown; functionCall?: unknown };
					return isNonEmptyString(p.text) || p.functionCall != null;
				});
			}
		} else if (
			d.type === "text_delta" ||
			d.type === "thinking_delta" ||
			d.type === "toolcall_delta" ||
			d.contentBlockDelta != null
		) {
			isDelta = true;
		}

		return { responseId, isDelta, serverDecodeMs };
	} catch {
		return { isDelta: false };
	}
};

interface DecodeTimingInput {
	tokens: number;
	validDurMs: number | null;
	wallMs: number;
	serverDecodeMs: number | null;
	streamSpanMs: number | null;
	streamDeltaCount: number;
	streamResponseId: string | null;
	messageResponseId?: string;
	updateSpanMs: number | null;
	updateDeltaCount: number;
}

const MIN_STREAM_SPAN_MS = 50;
const BURST_SPAN_RATE_CEILING = 2500;
const BURST_DUR_RATE_FLOOR = 500;

const selectDecodeMs = (input: DecodeTimingInput): number => {
	const {
		tokens,
		validDurMs,
		wallMs,
		serverDecodeMs,
		streamSpanMs,
		streamDeltaCount,
		streamResponseId,
		messageResponseId,
		updateSpanMs,
		updateDeltaCount,
	} = input;

	if (
		serverDecodeMs !== null &&
		Number.isFinite(serverDecodeMs) &&
		serverDecodeMs > 0 &&
		(validDurMs === null || serverDecodeMs <= validDurMs * 1.05)
	) {
		return serverDecodeMs;
	}

	const isUsableSpan = (spanMs: number, deltaCount: number): boolean => {
		if (deltaCount < 2 || spanMs < MIN_STREAM_SPAN_MS) return false;
		if (validDurMs !== null) {
			if (spanMs > validDurMs * 1.05) return false;
			if (
				tokens > 0 &&
				tokens / (spanMs / 1000) > BURST_SPAN_RATE_CEILING &&
				tokens / (validDurMs / 1000) < BURST_DUR_RATE_FLOOR
			) {
				return false;
			}
		}
		return true;
	};

	const responseIdMatches =
		streamResponseId === null ||
		!messageResponseId ||
		streamResponseId === messageResponseId;
	if (
		responseIdMatches &&
		streamSpanMs !== null &&
		isUsableSpan(streamSpanMs, streamDeltaCount)
	) {
		return streamSpanMs;
	}

	if (
		streamDeltaCount === 0 &&
		updateSpanMs !== null &&
		isUsableSpan(updateSpanMs, updateDeltaCount)
	) {
		return updateSpanMs;
	}

	if (validDurMs !== null) return validDurMs;
	return wallMs;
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

// Footer preferences: which groups show, which timer mode, which theme.
// Precedence: defaults, then the /footer state file, then user settings.json,
// then project settings.json (pi merges those the same way). Anything missing,
// malformed, or unreadable falls back to the default of showing everything.
type TimerMode = "session" | "response";
type FooterTheme = "default" | "mono";
interface FooterSettings {
	input: boolean;
	output: boolean;
	cacheRead: boolean;
	cacheWrite: boolean;
	cacheHit: boolean;
	rate: boolean;
	timer: boolean;
	cost: boolean;
	context: boolean;
	timerMode: TimerMode;
	theme: FooterTheme;
	separator: boolean;
}

type ItemKey =
	| "input"
	| "output"
	| "cacheRead"
	| "cacheWrite"
	| "cacheHit"
	| "rate"
	| "timer"
	| "cost"
	| "context";

const ITEM_KEYS: ItemKey[] = [
	"input",
	"output",
	"cacheRead",
	"cacheWrite",
	"cacheHit",
	"rate",
	"timer",
	"cost",
	"context",
];
const ITEM_LABELS: Record<ItemKey, string> = {
	input: "↑ input",
	output: "↓ output",
	cacheRead: "↺ cache read",
	cacheWrite: "✎ cache write",
	cacheHit: "◎ cache hit",
	rate: "⚡ tok/s",
	timer: "timer",
	cost: "$ cost",
	context: "context bar",
};
const TIMER_MODES: TimerMode[] = ["session", "response"];
const FOOTER_THEMES: FooterTheme[] = ["default", "mono"];

const DEFAULT_SETTINGS: FooterSettings = {
	input: true,
	output: true,
	cacheRead: true,
	cacheWrite: true,
	cacheHit: true,
	rate: true,
	timer: true,
	cost: true,
	context: true,
	timerMode: "session",
	theme: "default",
	separator: true,
};

// The /footer command persists here, atomically, inside the agent dir. This
// is the only file the extension ever writes (see SECURITY.md).
const STATE_FILE_NAME = "footer-stats-state.json";

const readFooterSettings = (path: string): Partial<FooterSettings> | undefined => {
	try {
		const settings = JSON.parse(readFileSync(path, "utf8"));
		const value = settings?.footerStats;
		if (typeof value !== "object" || value === null) return undefined;
		const out: Partial<FooterSettings> = {};
		for (const key of ITEM_KEYS) {
			const v = (value as Record<string, unknown>)[key];
			if (typeof v === "boolean") out[key] = v;
		}
		if (TIMER_MODES.includes(value.timerMode as TimerMode)) out.timerMode = value.timerMode;
		if (FOOTER_THEMES.includes(value.theme as FooterTheme)) out.theme = value.theme;
		if (typeof value.separator === "boolean") out.separator = value.separator;
		return out;
	} catch {
		return undefined;
	}
};

const loadSettings = (cwd: string): FooterSettings => ({
	...DEFAULT_SETTINGS,
	...readFooterSettings(join(getAgentDir(), STATE_FILE_NAME)),
	...readFooterSettings(join(getAgentDir(), "settings.json")),
	...readFooterSettings(join(cwd, CONFIG_DIR_NAME, "settings.json")),
});

const writeStateFile = (settings: FooterSettings): void => {
	try {
		const path = join(getAgentDir(), STATE_FILE_NAME);
		writeFileSync(`${path}.tmp`, `${JSON.stringify({ footerStats: settings }, null, 2)}\n`);
		renameSync(`${path}.tmp`, path);
	} catch {
		// Persistence is best-effort: a failed write never breaks the footer.
	}
};

interface UsageLike {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	cost?: { total?: number; totalFromProvider?: boolean };
}

interface ScanResult {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	costIsEstimate: boolean;
	cacheHitRate: number | undefined;
}

interface PricingMessage {
	role?: string;
	provider?: unknown;
	model?: unknown;
	usage?: UsageLike;
	timestamp?: unknown;
}

interface ScanEntry {
	type?: string;
	timestamp?: unknown;
	usage?: UsageLike;
	message?: PricingMessage;
}

// --- provider cost normalization -------------------------------------------
//
// pi records `usage.cost.total` on every message. OpenRouter-style providers
// report the billed amount themselves (`totalFromProvider: true`); the footer
// shows those verbatim. Every other total is pi-ai's local estimate, so the
// footer prefixes it with `≈`.
//
// DeepSeek direct returns only token counts, never a dollar cost. Since
// 2026-08-16 16:00 UTC its API has peak/off-peak pricing: weekdays
// 01:00-04:00 and 06:00-10:00 UTC are peak, Chinese public holidays and
// weekends are off-peak all day, and off-peak rates are exactly half the peak
// rates. pi-ai's catalog carries only the peak rates, so message costs in an
// off-peak DeepSeek session need the documented discount applied here.
// Source: https://api-docs.deepseek.com/quick_start/pricing/ (verified
// 2026-12-17; 2026 and 2027 holiday calendars from the State Council notices).
//
// Safety rules: an entry is never discounted unless (1) it is a direct
// DeepSeek assistant message, (2) both request start and completion fall after
// the pricing cutover and inside one off-peak period, and (3) pi's stored
// estimate matches our peak-rate calculation within 0.5%. A request crossing
// a boundary, a catalog-price mismatch, or an unknown model keeps the stored
// (peak) estimate. Missing holiday years default to peak on weekdays inside
// peak windows, never to an unverified discount.

const DEEPSEEK_PRICING_EFFECTIVE_MS = Date.UTC(2026, 7, 16, 16, 0, 0); // 2026-08-16 16:00 UTC
const DEEPSEEK_PRICING_VERIFIED = "2026-12-17";
const DEEPSEEK_HOLIDAY_YEARS = "2026-2027";

interface TokenRates {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

interface DeepSeekModelRates {
	peak: TokenRates;
	offPeak: TokenRates;
}

const DEEPSEEK_RATES: Record<string, DeepSeekModelRates> = {
	"deepseek-flash": {
		peak: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0 },
		offPeak: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
	},
	"deepseek-v4-pro": {
		peak: { input: 1.32, output: 3.96, cacheRead: 0.044, cacheWrite: 0 },
		offPeak: { input: 0.66, output: 1.98, cacheRead: 0.022, cacheWrite: 0 },
	},
};

// Retired/legacy API names are routed by DeepSeek to V4.1 Flash at the Flash
// price. Normalize them before the rate lookup.
const DEEPSEEK_MODEL_ALIASES: Record<string, string> = {
	"deepseek-v4-flash": "deepseek-flash",
	"deepseek-v4-flash-vision-exp": "deepseek-flash",
};

// Official mainland China public holiday ranges (State Council notices for
// 2026 and 2027). Weekends inside these ranges are already off-peak; make-up
// weekend workdays remain weekends and therefore off-peak as well.
const DEEPSEEK_CN_HOLIDAY_RANGES: Record<number, ReadonlyArray<readonly [string, string]>> = {
	2026: [
		["2026-01-01", "2026-01-03"],
		["2026-02-15", "2026-02-23"],
		["2026-04-04", "2026-04-06"],
		["2026-05-01", "2026-05-05"],
		["2026-06-19", "2026-06-21"],
		["2026-09-25", "2026-09-27"],
		["2026-10-01", "2026-10-07"],
	],
	2027: [
		["2027-01-01", "2027-01-03"],
		["2027-02-05", "2027-02-13"],
		["2027-04-03", "2027-04-05"],
		["2027-05-01", "2027-05-05"],
		["2027-06-09", "2027-06-09"],
		["2027-09-15", "2027-09-15"],
		["2027-10-01", "2027-10-07"],
	],
};

const expandHolidayRange = (start: string, end: string): string[] => {
	const out: string[] = [];
	const startMs = Date.parse(`${start}T00:00:00Z`);
	const endMs = Date.parse(`${end}T00:00:00Z`);
	if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return out;
	for (let ms = startMs; ms <= endMs && out.length < 32; ms += 86_400_000) {
		out.push(new Date(ms).toISOString().slice(0, 10));
	}
	return out;
};

const DEEPSEEK_CN_HOLIDAYS = new Set<string>(
	Object.values(DEEPSEEK_CN_HOLIDAY_RANGES).flatMap((ranges) =>
		ranges.flatMap(([start, end]) => expandHolidayRange(start, end)),
	),
);

const deepSeekPeakAt = (ms: number): boolean => {
	const d = new Date(ms);
	const weekday = d.getUTCDay();
	if (weekday === 0 || weekday === 6) return false;
	const hour = d.getUTCHours();
	if (!((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10))) return false;
	// China Standard Time is UTC+8 with no DST. Peak windows map to 09:00-12:00
	// and 14:00-18:00 Beijing time on the same calendar date.
	const cnDate = new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
	return !DEEPSEEK_CN_HOLIDAYS.has(cnDate);
};

const parseEpochMs = (value: unknown): number | null => {
	// Valid epoch ms from 1973 through dates with room for the UTC+8 offset and
	// no risk of an invalid Date when the holiday date is computed.
	const minMs = 100_000_000_000;
	const maxMs = 8_639_000_000_000_000;
	if (typeof value === "number" && Number.isFinite(value) && value > minMs && value < maxMs) return value;
	if (typeof value === "string" && value.length > 0) {
		const ms = Date.parse(value);
		if (Number.isFinite(ms) && ms > minMs && ms < maxMs) return ms;
	}
	return null;
};

const deepSeekRatesFor = (model: unknown): DeepSeekModelRates | undefined => {
	if (typeof model !== "string") return undefined;
	const normalized = model.trim().toLowerCase().replace(/\[[^\]]*\]$/, "").trim();
	return DEEPSEEK_RATES[DEEPSEEK_MODEL_ALIASES[normalized] ?? normalized];
};

const costFromRates = (usage: UsageLike, rates: TokenRates): number =>
	(safeNum(usage.input) * rates.input +
		safeNum(usage.output) * rates.output +
		safeNum(usage.cacheRead) * rates.cacheRead +
		safeNum(usage.cacheWrite) * rates.cacheWrite) /
	1_000_000;

const storedCost = (usage: UsageLike): number => safeNum(usage.cost?.total);

const repriceDeepSeekMessage = (
	message: PricingMessage,
	usage: UsageLike,
	entryTimestamp: unknown,
): number => {
	const stored = storedCost(usage);
	if (usage.cost?.totalFromProvider === true) return stored;
	const provider = typeof message.provider === "string" ? message.provider.trim().toLowerCase() : "";
	if (provider !== "deepseek") return stored;
	const rates = deepSeekRatesFor(message.model);
	if (!rates) return stored;

	const startMs = parseEpochMs(message.timestamp) ?? parseEpochMs(entryTimestamp);
	const endMs = parseEpochMs(entryTimestamp) ?? startMs;
	if (startMs === null || endMs === null) return stored;
	if (Math.min(startMs, endMs) < DEEPSEEK_PRICING_EFFECTIVE_MS) return stored;

	const startPeak = deepSeekPeakAt(startMs);
	const endPeak = deepSeekPeakAt(endMs);
	// Boundary-crossing requests have an undocumented billing instant: keep
	// the stored peak-rate estimate rather than guessing a discount.
	if (startPeak !== endPeak || startPeak) return stored;

	// Only trust the discount when pi's stored estimate really was calculated
	// from the peak rates we know. A mismatch means the catalog changed or the
	// entry came from an older price list, so leave the stored estimate alone.
	const expectedPeak = costFromRates(usage, rates.peak);
	if (expectedPeak <= 0) return stored;
	const tolerance = Math.max(1e-9, expectedPeak * 0.005);
	if (Math.abs(stored - expectedPeak) > tolerance) return stored;
	return costFromRates(usage, rates.offPeak);
};

const scanSession = (entries: readonly unknown[]): ScanResult => {
	const result: ScanResult = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		cost: 0,
		costIsEstimate: false,
		cacheHitRate: undefined,
	};
	for (const raw of entries) {
		const entry = raw as ScanEntry;
		let usage: UsageLike | undefined;
		let entryCost: number | undefined;
		if (entry.type === "usage") {
			usage = entry.usage;
		} else if (entry.type === "message" && entry.message?.usage) {
			usage = entry.message.usage;
			if (entry.message.role === "assistant") {
				const promptTokens =
					safeNum(usage.input) + safeNum(usage.cacheRead) + safeNum(usage.cacheWrite);
				if (promptTokens > 0) {
					result.cacheHitRate = (safeNum(usage.cacheRead) / promptTokens) * 100;
				}
				entryCost = repriceDeepSeekMessage(entry.message, usage, entry.timestamp);
			}
		} else if (
			(entry.type === "branch_summary" || entry.type === "compaction") &&
			entry.usage
		) {
			usage = entry.usage;
		}
		if (!usage) continue;
		result.input += safeNum(usage.input);
		result.output += safeNum(usage.output);
		result.cacheRead += safeNum(usage.cacheRead);
		result.cacheWrite += safeNum(usage.cacheWrite);
		const cost = entryCost ?? storedCost(usage);
		result.cost += cost;
		if (cost > 0 && usage.cost?.totalFromProvider !== true) result.costIsEstimate = true;
	}
	return result;
};

// --- extension ------------------------------------------------------------

export default function (pi: ExtensionAPI) {
	let ctxRef: ExtensionContext | null = null;
	let autoCompact = true;
	let settings: FooterSettings = DEFAULT_SETTINGS;

	// Per-session token-rate accumulator & working-run timer. Kept inside the
	// extension closure so concurrent in-process sessions (e.g. subagents)
	// never clobber each other's state.
	let totalTokens = 0;
	let totalMs = 0;
	let turnStartMs: number | null = null;
	let tuiRef: { requestRender(): void } | null = null;

	let streamFirstDeltaMs: number | null = null;
	let streamLastDeltaMs: number | null = null;
	let streamDeltaCount = 0;
	let streamResponseId: string | null = null;
	let serverDecodeMs: number | null = null;
	let updateFirstDeltaMs: number | null = null;
	let updateLastDeltaMs: number | null = null;
	let updateDeltaCount = 0;

	const resetStreamTiming = (): void => {
		streamFirstDeltaMs = null;
		streamLastDeltaMs = null;
		streamDeltaCount = 0;
		streamResponseId = null;
		serverDecodeMs = null;
		updateFirstDeltaMs = null;
		updateLastDeltaMs = null;
		updateDeltaCount = 0;
	};

	const resetTurnTiming = (): void => {
		turnStartMs = null;
		resetStreamTiming();
	};

	let runStartMs: number | null = null;
	let activeMs = 0;
	let lastRunMs = 0;
	let runTimer: ReturnType<typeof setInterval> | null = null;

	const stopRunTimer = (): void => {
		if (runTimer !== null) {
			clearInterval(runTimer);
			runTimer = null;
		}
	};

	const rateText = (): string | null => formatRate(totalTokens, totalMs);

	pi.on("session_start", async (_event, ctx) => {
		ctxRef = ctx;
		autoCompact = autoCompactEnabled(ctx.cwd);
		settings = loadSettings(ctx.cwd);

		// Reset before seeding so rates never mix across sessions and seeding
		// stays idempotent if session_start fires more than once for one session.
		totalTokens = 0;
		totalMs = 0;
		resetTurnTiming();
		stopRunTimer();
		runStartMs = null;
		activeMs = 0;
		lastRunMs = 0;

		// Seed the rate accumulator from session history. Entries written by
		// recent pi versions carry message.durationMs (exact); older entries fall
		// back to entry - message.timestamp (request start -> persistence) or
		// entry-timestamp gaps (approximate, includes queue/TTFT gaps).
		let prevTs: number | null = null;
		for (const raw of ctx.sessionManager.getEntries()) {
			const entry = raw as {
				type?: string;
				timestamp?: string;
				message?: {
					role?: string;
					usage?: UsageLike;
					durationMs?: number;
					timestamp?: number;
				};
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
				} else if (tokens > 0 && !Number.isNaN(ts)) {
					const msgTs = entry.message.timestamp;
					if (typeof msgTs === "number" && Number.isFinite(msgTs) && ts > msgTs) {
						totalTokens += tokens;
						totalMs += ts - msgTs;
					} else if (prevTs !== null && ts > prevTs) {
						totalTokens += tokens;
						totalMs += ts - prevTs;
					}
				}
			}
			if (!Number.isNaN(ts)) prevTs = ts;
		}

		if (ctx.hasUI) {
			// The footer renders on every frame; scanning the whole session and
			// computing context usage is O(session). Cache both, keyed on the
			// things that actually change them (leaf, entry count, model), the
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
						const sessionManager = context.sessionManager as {
							getEntries: () => readonly unknown[];
							getEntryCount?: () => number;
							getLeafId?: () => string | null;
							getSessionId?: () => string;
						};
						const sessionId = sessionManager.getSessionId?.() ?? "";
						const leafId = sessionManager.getLeafId?.() ?? "";
						const knownCount = sessionManager.getEntryCount?.();
						let entries: readonly unknown[] | undefined;
						const entryCount = knownCount ?? (entries = sessionManager.getEntries()).length;
						const cacheKey = `${sessionId}|${leafId}|${entryCount}|${context.model?.id ?? ""}|${context.model?.contextWindow ?? 0}`;
						if (!scanCache || scanCache.key !== cacheKey) {
							entries ??= sessionManager.getEntries();
							scanCache = { key: cacheKey, stats: scanSession(entries), usage: context.getContextUsage() };
						}
						const stats = scanCache.stats;
						// Segments are grouped: related pairs stay one space apart and
						// only group boundaries spread across the available width, each
						// boundary carrying a dim │ separator when the separator
						// setting is on.
												// mono theme renders every stat in muted color with no bold
						// accents, keeping the line quiet; default keeps the palette.
						const mono = settings.theme === "mono";
						const paint = {
							fg: (color: string, text: string): string =>
								theme.fg(mono ? "muted" : color, text),
						};
						const groups: string[][] = [];
						const group = (...items: string[]): void => {
							groups.push(items);
						};
						// Groups show unless disabled through footerStats settings;
						// unknown values within a shown group render as —
						if (settings.input || settings.output) {
							const pair: string[] = [];
							if (settings.input) pair.push(paint.fg("accent", `↑${fmtTokens(stats.input)}`));
							if (settings.output) pair.push(paint.fg("success", `↓${fmtTokens(stats.output)}`));
							group(...pair);
						}
						if (settings.cacheRead || settings.cacheWrite || settings.cacheHit) {
							const cacheSegs: string[] = [];
							if (settings.cacheRead) cacheSegs.push(paint.fg("muted", `↺ R${fmtTokens(stats.cacheRead)}`));
							if (settings.cacheWrite) cacheSegs.push(paint.fg("warning", `✎ W${fmtTokens(stats.cacheWrite)}`));
							if (settings.cacheHit) {
								cacheSegs.push(
									stats.cacheHitRate !== undefined
										? paint.fg(
												stats.cacheHitRate >= 90
													? "success"
													: stats.cacheHitRate >= 50
														? "warning"
														: "muted",
												`◎ CH${stats.cacheHitRate.toFixed(1)}%`,
											)
										: paint.fg("muted", "◎ CH—"),
								);
							}
							group(...cacheSegs);
						}
						const rate = rateText();
						// Timer: session mode shows cumulative working time (plus the
						// current run while active); response mode shows the current
						// run's elapsed time, then the last run's duration once idle.
						const running = runStartMs !== null;
						const currentRunMs = running ? Math.max(0, Date.now() - runStartMs) : 0;
						const elapsed =
							settings.timerMode === "response"
								? running
									? currentRunMs
									: lastRunMs
								: running
									? activeMs + currentRunMs
									: activeMs;
						const glyph = running
							? SPINNER_FRAMES[Math.floor(elapsed / SPINNER_STEP_MS) % SPINNER_FRAMES.length]
							: SPINNER_IDLE;
						// Throughput and work time read as one performance pair.
						const perf: string[] = [];
						if (settings.rate) perf.push(paint.fg("bashMode", rate ? `⚡${rate} tok/s` : "⚡ — tok/s"));
						if (settings.timer) perf.push(paint.fg("accent", `${glyph} ${formatDuration(elapsed)}`));
						if (perf.length > 0) group(...perf);
						if (settings.cost) {
							group(paint.fg("mdLink", `${stats.costIsEstimate ? "≈" : ""}$${stats.cost.toFixed(3)}`));
						}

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
						// 10-cell bar: one cell per 10% used, so it tracks the real percentage.
						// ▄ (half block) filled / ▁ (eighth block) empty keeps the bar short;
						// both are standard block elements (space-safe in most terminal fonts,
						// unlike ▰/▱). At least one filled cell when there is any usage.
						let filled = Math.round(percentValue / 10);
						if (percentValue > 0 && filled === 0) filled = 1;
						if (percent === null || percent === undefined) filled = 0;
						filled = Math.min(10, Math.max(0, filled));
						const bar = "▄".repeat(filled) + "▁".repeat(10 - filled);
						if (settings.context) {
							if (!mono && percentValue > 90) group(theme.bold(paint.fg("error", `${bar} ${pctStr}`)));
							else if (!mono && percentValue > 70) group(paint.fg("warning", `${bar} ${pctStr}`));
							else group(paint.fg("dim", `${bar} ${pctStr}`));
						}
// Right side: provider + model + thinking level
						let rightRaw = context.model?.id || "no-model";
						if (context.model?.reasoning) {
							const level = context.thinkingLevel || "off";
							rightRaw =
								level === "off" ? `${rightRaw} • thinking off` : `${rightRaw} • ${level}`;
						}

						// Spread segments across available width (capped spacing), right-align model
						let statsLeft = groups.flat().join(" ");
						if (visibleWidth(statsLeft) > width) {
							statsLeft = truncateToWidth(statsLeft, width, "...");
						}
						const sepPainted = theme.fg("dim", GROUP_SEPARATOR);
						const statsWidth = visibleWidth(statsLeft);
						if (footerData.getAvailableProviderCount() > 1 && context.model) {
							const withProvider = `(${context.model.provider}) ${rightRaw}`;
							if (statsWidth + 2 + visibleWidth(withProvider) <= width) {
								rightRaw = withProvider;
							}
						}
						const rightSide = theme.fg("dim", rightRaw);
						const rightWidth = visibleWidth(rightSide);
						let statsLine: string;
						if (statsWidth + 2 + rightWidth <= width) {
							const avail = width - rightWidth - 2;
							const extra = avail - statsWidth;
							const gaps = groups.length - 1;
							if (gaps > 0 && extra >= gaps) {
								const per = Math.min(6, Math.floor(extra / gaps));
								if (per > 0) {
									const joiner = settings.separator
										? " ".repeat(per + 1) + sepPainted + " ".repeat(per + 1)
										: " ".repeat(per + 1);
									statsLeft = groups.map((g) => g.join(" ")).join(joiner);
								}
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
					},
					invalidate() {},
					render(width: number): string[] {
						try {
							return renderStats(width);
						} catch {
							// Never let a footer bug (e.g. pi API drift on an
							// untested version) break the TUI: degrade to one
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
		resetTurnTiming();
		stopRunTimer();
		runStartMs = null;
		activeMs = 0;
		lastRunMs = 0;
		tuiRef = null;
		ctxRef = null;
	});

	pi.on("before_provider_request", () => {
		// Clear stream/update timing before each HTTP request (including retries
		// and reissues) so an aborted attempt never leaks into the final response.
		resetStreamTiming();
	});

	pi.on("provider_stream_event", (event) => {
		const info = inspectProviderChunk(event.data);
		if (info.responseId !== undefined && info.responseId !== streamResponseId) {
			if (streamResponseId !== null) {
				streamFirstDeltaMs = null;
				streamLastDeltaMs = null;
				streamDeltaCount = 0;
				serverDecodeMs = null;
			}
			streamResponseId = info.responseId;
		}
		if (info.serverDecodeMs !== undefined) {
			serverDecodeMs = info.serverDecodeMs;
		}
		if (info.isDelta) {
			const now = Date.now();
			streamFirstDeltaMs ??= now;
			streamLastDeltaMs = Math.max(streamFirstDeltaMs, now);
			streamDeltaCount++;
		}
	});

	pi.on("message_update", (event) => {
		if (streamDeltaCount > 0) return;
		if ((event.message as { role?: string } | undefined)?.role !== "assistant") return;
		const kind = (event.assistantMessageEvent as { type?: string } | undefined)?.type;
		if (kind === "text_delta" || kind === "thinking_delta" || kind === "toolcall_delta") {
			const now = Date.now();
			updateFirstDeltaMs ??= now;
			updateLastDeltaMs = Math.max(updateFirstDeltaMs, now);
			updateDeltaCount++;
		}
	});

	pi.on("message_start", async (event) => {
		if ((event.message as { role?: string } | undefined)?.role === "assistant") {
			turnStartMs = Date.now();
		}
	});

	pi.on("message_end", async (event) => {
		const message = event.message as
			| { role?: string; usage?: UsageLike; durationMs?: number; responseId?: string }
			| undefined;
		if (message?.role !== "assistant") return;
		const wallMs = turnStartMs === null ? 0 : Math.max(0, Date.now() - turnStartMs);
		const durMs = message.durationMs;
		const validDurMs =
			typeof durMs === "number" && Number.isFinite(durMs) && durMs > 0 ? durMs : null;
		const tokens = generatedTokens(message.usage);
		const streamSpanMs =
			streamFirstDeltaMs !== null && streamLastDeltaMs !== null
				? Math.max(0, streamLastDeltaMs - streamFirstDeltaMs)
				: null;
		const updateSpanMs =
			updateFirstDeltaMs !== null && updateLastDeltaMs !== null
				? Math.max(0, updateLastDeltaMs - updateFirstDeltaMs)
				: null;
		const elapsedMs = selectDecodeMs({
			tokens,
			validDurMs,
			wallMs,
			serverDecodeMs,
			streamSpanMs,
			streamDeltaCount,
			streamResponseId,
			messageResponseId: message.responseId,
			updateSpanMs,
			updateDeltaCount,
		});
		resetTurnTiming();
		if (tokens > 0 && elapsedMs > 0) {
			totalTokens += tokens;
			totalMs += elapsedMs;
			tuiRef?.requestRender();
		}
	});

	// Timer: agent_start opens a run (fast ticker); agent_settled is the
	// final-idle signal (agent_end is not final; pi may retry or continue) and
	// folds the run's elapsed time into the session total. The ticker is torn
	// down on settle/shutdown/dispose.
	pi.on("agent_start", async () => {
		if (runStartMs === null) runStartMs = Date.now();
		stopRunTimer();
		runTimer = setInterval(() => tuiRef?.requestRender(), SPINNER_STEP_MS);
		runTimer.unref?.();
		tuiRef?.requestRender();
	});

	pi.on("agent_settled", async () => {
		resetTurnTiming();
		if (runStartMs !== null) {
			const delta = Math.max(0, Date.now() - runStartMs);
			activeMs += delta;
			lastRunMs = delta;
		}
		runStartMs = null;
		stopRunTimer();
		tuiRef?.requestRender();
	});

	for (const eventName of [
		"model_select",
		"thinking_level_select",
		"session_info_changed",
		"session_tree",
		"session_compact",
	] as const) {
		pi.on(eventName, () => {
			tuiRef?.requestRender();
		});
	}

	// /footer command: show or change groups, timer mode, and theme. Changes
	// persist to the agent-dir state file, so they survive restarts.
	pi.registerCommand("footer", {
		description: "Show or change the pi-footer-stats footer: groups, timer mode, theme",
		handler: async (args, ctx) => {
			const notify = (message: string, kind: "info" | "error"): void => {
				ctx.ui.notify(message, kind);
			};
			const parts = String(args ?? "").trim().split(/\s+/).filter(Boolean);
			const [sub, ...rest] = parts;
			const apply = (next: FooterSettings, message: string): void => {
				settings = next;
				writeStateFile(next);
				tuiRef?.requestRender();
				notify(message, "info");
			};
			if (sub === undefined) {
				// No arguments: open the checkbox menu. Space toggles the row under
				// the cursor and applies it immediately, so the footer behind the
				// menu updates live; up/down move; Enter or Escape closes. Nothing
				// is discarded on close because every toggle persisted on the spot.
				await ctx.ui.custom<null>((tui, menuTheme, keybindings, done) => {
					const rows: Array<{ kind: "item"; key: ItemKey } | { kind: "timer" } | { kind: "theme" } | { kind: "separator" }> = [
						...ITEM_KEYS.map((key) => ({ kind: "item", key })),
						{ kind: "timer" },
						{ kind: "theme" },
						{ kind: "separator" },
					];
					let cursor = 0;
					const rowLabel = (row: (typeof rows)[number]): string => {
						if (row.kind === "item") return `${settings[row.key] ? "[x]" : "[ ]"} ${ITEM_LABELS[row.key]}`;
						if (row.kind === "timer") return `timer mode: ${settings.timerMode}`;
						if (row.kind === "separator") return `${settings.separator ? "[x]" : "[ ]"} │ group separator`;
						return `theme: ${settings.theme}`;
					};
					return {
						render(width: number): string[] {
							return [
								menuTheme.fg("accent", "footer settings"),
								...rows.map((row, i) =>
									truncateToWidth(`${cursor === i ? "> " : "  "}${rowLabel(row)}`, width),
								),
								truncateToWidth(
									menuTheme.fg("dim", "space toggles, up/down moves, enter or esc closes"),
									width,
								),
							];
						},
						handleInput(data: string): void {
							if (data === " ") {
								const row = rows[cursor];
								if (row.kind === "item") {
									apply(
										{ ...settings, [row.key]: !settings[row.key] },
										`footer: ${ITEM_LABELS[row.key]} ${settings[row.key] ? "hidden" : "shown"}`,
									);
								} else if (row.kind === "timer") {
									const mode: TimerMode = settings.timerMode === "session" ? "response" : "session";
									apply({ ...settings, timerMode: mode }, `footer: timer mode ${mode}`);
								} else if (row.kind === "separator") {
									const next = !settings.separator;
									apply({ ...settings, separator: next }, `footer: group separator ${next ? "on" : "off"}`);
								} else {
									const name: FooterTheme = settings.theme === "default" ? "mono" : "default";
									apply({ ...settings, theme: name }, `footer: theme ${name}`);
								}
							} else if (keybindings.matches(data, "tui.select.up") || data === "\x1b[A") {
								cursor = (cursor + rows.length - 1) % rows.length;
							} else if (keybindings.matches(data, "tui.select.down") || data === "\x1b[B") {
								cursor = (cursor + 1) % rows.length;
							} else if (
								keybindings.matches(data, "tui.select.confirm") ||
								data === "\r" ||
								data === "\n"
							) {
								done(null);
							} else if (
								keybindings.matches(data, "tui.select.cancel") ||
								data === "\x1b" ||
								data === "\x1b\x1b"
							) {
								done(null);
							}
						},
						invalidate() {},
					};
				});
				return;
			}
			if (sub === "status") {
				const on = ITEM_KEYS.filter((key) => settings[key]).map((key) => ITEM_LABELS[key]).join(", ");
				notify(
					`footer on: ${on || "none"} | timer: ${settings.timerMode} | theme: ${settings.theme} | separator: ${settings.separator ? "on" : "off"} | cost: ≈ marks estimates; DeepSeek off-peak schedule verified ${DEEPSEEK_PRICING_VERIFIED}, CN holidays ${DEEPSEEK_HOLIDAY_YEARS}`,
					"info",
				);
				return;
			}
			if (sub === "hide" || sub === "show") {
				const key = rest[0] as ItemKey | undefined;
				if (key === undefined || !ITEM_KEYS.includes(key)) {
					notify(`usage: /footer ${sub} <${ITEM_KEYS.join("|")}>`, "error");
					return;
				}
				apply(
					{ ...settings, [key]: sub === "show" },
					`footer: ${ITEM_LABELS[key]} ${sub === "show" ? "shown" : "hidden"}`,
				);
				return;
			}
			if (sub === "timer") {
				const mode = rest[0] as TimerMode | undefined;
				if (mode === undefined || !TIMER_MODES.includes(mode)) {
					notify(`usage: /footer timer <${TIMER_MODES.join("|")}>`, "error");
					return;
				}
				apply({ ...settings, timerMode: mode }, `footer: timer mode ${mode}`);
				return;
			}
			if (sub === "theme") {
				const name = rest[0] as FooterTheme | undefined;
				if (name === undefined || !FOOTER_THEMES.includes(name)) {
					notify(`usage: /footer theme <${FOOTER_THEMES.join("|")}>`, "error");
					return;
				}
				apply({ ...settings, theme: name }, `footer: theme ${name}`);
				return;
			}
			if (sub === "reset") {
				apply({ ...DEFAULT_SETTINGS }, "footer: reset to defaults");
				return;
			}
			notify("usage: /footer [status|hide|show|timer|theme|reset]", "error");
		},
	});
}
