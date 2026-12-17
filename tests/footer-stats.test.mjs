#!/usr/bin/env node
/**
 * Regression tests for the footer-stats extension.
 *
 * Run:  node tests/footer-stats.test.mjs   (from the repo/package root, or via
 *       the symlinked copy at ~/.pi/agent/tests/)
 *
 * The extension is resolved relative to THIS file (../extensions/footer-stats.ts),
 * so the suite works from a git checkout, an npm-installed pi package, or a
 * symlinked agent dir. The pi runtime (jiti + @earendil-works packages) is
 * resolved from: FOOTER_STATS_TEST_MODULES (test hook) → the agent dir's
 * managed install → npm's global root (CI). Import aliases for the bare
 * package specifiers are set up explicitly, then the extension is driven with
 * mock ctx/theme/footerData: no TUI required.
 * Exits non-zero on any failure so it can gate future edits.
 */

import { readdirSync, existsSync, readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { execSync } from "node:child_process";

// The agent dir can be relocated via PI_CODING_AGENT_DIR (--agent-dir sets it
// at startup); respect it so tests work on machines with a custom config
// location. Captured at load, before tests mutate the env for their own cases.
const expandTilde = (p) => (p === "~" || p.startsWith("~/")) ? join(homedir(), p.slice(1)) : p;
const AGENT_DIR = process.env.PI_CODING_AGENT_DIR
	? expandTilde(process.env.PI_CODING_AGENT_DIR)
	: join(homedir(), ".pi", "agent");

// --- resolve the pi runtime (jiti + @earendil-works packages) -------------
// Dependencies may be hoisted (managed install: everything under one
// node_modules) or nested (npm-global installs can place jiti inside
// pi-coding-agent's own node_modules), so resolve each package individually
// across candidate roots instead of assuming a single modules root.
function resolvePiRuntime() {
	// Test hook: explicit modules dir wins, strictly (verifies fallback paths).
	if (process.env.FOOTER_STATS_TEST_MODULES) {
		const root = process.env.FOOTER_STATS_TEST_MODULES;
		const jiti = join(root, "jiti");
		const piCodingAgent = join(root, "@earendil-works", "pi-coding-agent");
		const piTui = join(root, "@earendil-works", "pi-tui");
		if (!existsSync(jiti) || !existsSync(piCodingAgent) || !existsSync(piTui))
			throw new Error(`FOOTER_STATS_TEST_MODULES=${root} lacks jiti/@earendil-works packages.`);
		console.log(`Testing against override modules dir (${root})`);
		return { jiti, piCodingAgent, piTui };
	}

	const roots = [];

	// Managed install under the agent dir (current-version, newest fallback).
	const releasesDir = join(AGENT_DIR, "install", "releases");
	let version = null;
	try {
		version = readFileSync(join(AGENT_DIR, "install", "current-version"), "utf8").trim();
	} catch {
		// fall through to newest-release fallback
	}
	if (!version || !existsSync(join(releasesDir, version))) {
		let versions = [];
		try {
			versions = readdirSync(releasesDir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
		} catch {
			// releases dir missing entirely
		}
		version = versions[versions.length - 1] ?? null;
	}
	if (version) roots.push(join(releasesDir, version, "node_modules"));

	// npm-global install (e.g. CI runners: npm i -g @earendil-works/pi-coding-agent).
	let globalRoot = null;
	try {
		const out = execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
		// npm may emit extra lines (warnings/notices); the path is the last one.
		globalRoot = out.trim().split("\n").pop().trim();
	} catch {
		// npm unavailable
	}
	if (globalRoot) {
		roots.push(globalRoot);
		roots.push(join(globalRoot, "@earendil-works", "pi-coding-agent", "node_modules"));
	}

	const find = (rel) => {
		for (const root of roots) {
			const p = join(root, rel);
			if (existsSync(p)) return p;
		}
		return null;
	};
	const jiti = find("jiti");
	const piCodingAgent = find("@earendil-works/pi-coding-agent");
	const piTui = find("@earendil-works/pi-tui");
	if (!jiti || !piCodingAgent || !piTui) {
		const missing = [!jiti && "jiti", !piCodingAgent && "@earendil-works/pi-coding-agent", !piTui && "@earendil-works/pi-tui"].filter(Boolean).join(", ");
		throw new Error(
			`No pi install found (checked ${AGENT_DIR}/install/releases and npm global root ${globalRoot ?? "n/a"}).\n` +
			`Missing: ${missing}\n` +
			`These tests need a pi installation: use the managed installer, or\n` +
			`  npm install -g @earendil-works/pi-coding-agent\n` +
			`If your pi config lives elsewhere, set PI_CODING_AGENT_DIR.`,
		);
	}
	console.log(`Testing against pi runtime: ${piCodingAgent}${version ? ` (${version})` : ""}`);
	return { jiti, piCodingAgent, piTui };
}

const runtime = resolvePiRuntime();
const { createJiti } = await import(join(runtime.jiti, "lib", "jiti.mjs"));
const jiti = createJiti(import.meta.url, {
	alias: {
		"@earendil-works/pi-coding-agent": join(runtime.piCodingAgent, "dist", "index.js"),
		"@earendil-works/pi-tui": join(runtime.piTui, "dist", "index.js"),
	},
});
// Resolve the extension relative to THIS file, so the suite works from a git
// checkout, an npm-installed pi package, or a symlinked agent dir alike.
const mod = await jiti.import(join(import.meta.dirname, "..", "extensions", "footer-stats.ts"));

// --- test scaffolding ------------------------------------------------------

// Controllable clock: tests advance a fake offset instead of sleeping, so the
// suite runs in ~1s instead of burning real seconds on wall-clock windows.
const realDateNow = Date.now.bind(Date);
let clockOffsetMs = 0;
Date.now = () => realDateNow() + clockOffsetMs;
const advance = (ms) => {
	clockOffsetMs += ms;
};

// Fail fast: a hung interval or timer must end the suite, not stall CI.
const WATCHDOG_MS = 20_000;
const watchdog = setTimeout(() => {
	console.error(`\nFAIL: suite exceeded the ${WATCHDOG_MS / 1000}s watchdog`);
	process.exit(1);
}, WATCHDOG_MS);

// Hermetic agent dir: the suite must never read the developer's real
// settings or /footer state file.
const SUITE_AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-footer-suite-"));
process.env.PI_CODING_AGENT_DIR = SUITE_AGENT_DIR;
let failures = 0;
const check = (name, cond, detail) => {
	console.log(`${cond ? "PASS" : "FAIL"}: ${name}${detail ? ` (${detail})` : ""}`);
	if (!cond) failures++;
};

// Mock theme emitting real ANSI codes (pi-tui's visibleWidth strips them, so
// layout math behaves exactly as with the real theme; literal markers would not).
const ANSI = { accent: 35, success: 32, warning: 33, error: 31, muted: 90, dim: 2, bashMode: 36, mdLink: 34 };
const theme = {
	fg: (color, text) => `\x1b[${ANSI[color] ?? 0}m${text}\x1b[0m`,
	bold: (text) => `\x1b[1m${text}\x1b[22m`,
};

const plainTheme = { fg: (_c, t) => t, bold: (t) => t };

function makeInstance() {
	const handlers = {};
	handlers.commands = {};
	mod.default({
		on(name, fn) { (handlers[name] ??= []).push(fn); },
		registerCommand(name, def) { handlers.commands[name] = def; },
	});
	return handlers;
}

const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

function makeCtx(entries, opts = {}) {
	const {
		percent = 5,
		tokens = 50000,
		contextWindow = 1000000,
		cwd = "/tmp",
		model = { id: "TestModel", provider: "testprov", reasoning: true, contextWindow },
		thinkingLevel = "medium",
		sessionName,
		providerCount = 2,
		statuses,
	} = opts;
	let f = null;
	const ctx = {
		hasUI: true,
		cwd,
		model,
		thinkingLevel,
		sessionManager: { getEntries: () => entries, getSessionName: () => sessionName },
		getContextUsage: () => ({ tokens, contextWindow, percent }),
		ui: { setFooter: (x) => { f = x; } },
	};
	const renderLines = (width = 130, t = plainTheme) =>
		f({ requestRender() {} }, t, {
			getGitBranch: () => "main",
			getExtensionStatuses: () => statuses ?? new Map(),
			onBranchChange: () => () => {},
			getAvailableProviderCount: () => providerCount,
		}).render(width);
	return { ctx, render: (w = 130, t = plainTheme) => renderLines(w, t)[1], renderLines };
}

const rateFrom = (line) => {
	const m = line.match(/⚡\s*([\d.]+|—) tok\/s/);
	return m ? m[1] : null;
};

// --- 1. rate accuracy: reasoning is a subset of output, never double-counted ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	check("fresh session shows — rate", rateFrom(render()) === "—");

	h.message_start[0]({ message: { role: "assistant" } });
	advance(200);
	// output=100 INCLUDES reasoning=40; double-counting would yield ~700 tok/s
	h.message_end[0]({ message: { role: "assistant", usage: { output: 100, reasoning: 40 } } });
	const rate = parseFloat(rateFrom(render()));
	const expected = 100 / 0.2;
	check("rate counts output only (no reasoning double-count)", Math.abs(rate - expected) / expected < 0.25, `got ${rate}, expected ~${expected}`);
}

// --- 2. non-assistant messages never affect the accumulator ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	h.message_start[0]({ message: { role: "user" } });
	h.message_end[0]({ message: { role: "user" } });
	h.message_start[0]({ message: { role: "toolResult" } });
	h.message_end[0]({ message: { role: "toolResult", usage: { output: 999 } } });
	check("user/toolResult messages ignored", rateFrom(render()) === "—");
}

// --- 3. history seeding: accurate and idempotent ---
{
	const h = makeInstance();
	// assistant completed 10s after previous entry with output=1000 -> seeded 100 tok/s
	const entries = [
		{ type: "message", timestamp: iso(10000), message: { role: "user" } },
		{ type: "message", timestamp: iso(0), message: { role: "assistant", usage: { output: 1000 } } },
	];
	const { ctx, render } = makeCtx(entries);
	await h.session_start[0]({}, ctx);
	const r1 = parseFloat(rateFrom(render()));
	await h.session_start[0]({}, ctx); // second session_start for the same session
	const r2 = parseFloat(rateFrom(render()));
	check("seeded rate ≈ 100 tok/s", Math.abs(r1 - 100) <= 1, `got ${r1}`);
	check("re-seed is idempotent", r1 === r2, `${r1} vs ${r2}`);
}

// --- 4. lifecycle: no cross-session carryover ---
{
	const h = makeInstance();
	const a = makeCtx([
		{ type: "message", timestamp: iso(10000), message: { role: "user" } },
		{ type: "message", timestamp: iso(0), message: { role: "assistant", usage: { output: 1000 } } },
	]);
	await h.session_start[0]({}, a.ctx);
	h.message_start[0]({ message: { role: "assistant" } });
	advance(50);
	h.message_end[0]({ message: { role: "assistant", usage: { output: 500 } } });

	const b = makeCtx([], { percent: null, tokens: null });
	await h.session_shutdown[0]({}, {});
	await h.session_start[0]({}, b.ctx);
	check("new session starts fresh after shutdown", rateFrom(b.render()) === "—");
}

// --- 5. edge cases: zero tokens, aborted starts ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	h.message_start[0]({ message: { role: "assistant" } });
	h.message_end[0]({ message: { role: "assistant", usage: { output: 0 } } }); // zero tokens skipped
	h.message_start[0]({ message: { role: "assistant" } });
	h.message_start[0]({ message: { role: "assistant" } }); // aborted start overwritten, no corruption
	advance(100);
	h.message_end[0]({ message: { role: "assistant", usage: { output: 50 } } });
	const rate = parseFloat(rateFrom(render()));
	check("zero-token and aborted-start cases safe", Math.abs(rate - 500) / 500 < 0.3, `got ${rate}, expected ~500`);
}

// --- 5b. durationMs is the primary time source (burst-delivered streams) ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	h.message_start[0]({ message: { role: "assistant" } });
	advance(200);
	// Wall window ≈200ms would give ~500 tok/s; durationMs=1000 must win → ~100.
	h.message_end[0]({ message: { role: "assistant", usage: { output: 100 }, durationMs: 1000 } });
	const rate = parseFloat(rateFrom(render()));
	check("durationMs overrides collapsed wall clock", Math.abs(rate - 100) / 100 < 0.25, `got ${rate}, expected ~100`);

	// Invalid durationMs falls back to the wall window (started ~now → small).
	h.message_start[0]({ message: { role: "assistant" } });
	advance(100);
	h.message_end[0]({ message: { role: "assistant", usage: { output: 50 }, durationMs: 0 } });
	const rate2 = parseFloat(rateFrom(render()));
	check("non-positive durationMs falls back to wall clock", Number.isFinite(rate2) && rate2 > 0, `got ${rate2}`);
}

// --- 5c. seeding prefers durationMs over timestamp gaps ---
{
	const h = makeInstance();
	// Timestamp gap says 10s (→100 tok/s); durationMs says 5s (→200 tok/s).
	const entries = [
		{ type: "message", timestamp: iso(10000), message: { role: "user" } },
		{ type: "message", timestamp: iso(0), message: { role: "assistant", usage: { output: 1000 }, durationMs: 5000 } },
	];
	const { ctx, render } = makeCtx(entries);
	await h.session_start[0]({}, ctx);
	const r = parseFloat(rateFrom(render()));
	check("seeded rate uses durationMs when present", Math.abs(r - 200) <= 2, `got ${r}, expected ~200`);
}

// --- 5d. invalid durationMs values fall back to the wall clock -------------
// A bad value must never poison the accumulator (Infinity duration would make
// totalMs permanent-Inf and freeze the rate at its placeholder) nor produce a bogus rate.
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	const bad = [Number.NaN, Number.POSITIVE_INFINITY, -1000, "1000", null, undefined];
	for (const value of bad) {
		h.message_start[0]({ message: { role: "assistant" } });
		advance(50);
		h.message_end[0]({ message: { role: "assistant", usage: { output: 100 }, durationMs: value } });
		const rate = parseFloat(rateFrom(render()));
		check(
			`invalid durationMs ${String(value)} falls back to wall clock`,
			Number.isFinite(rate) && rate > 0,
			`got ${rateFrom(render())}`,
		);
	}
}

// --- 5e. durationMs alone suffices: message_end without message_start ------
// pi can finalize a message the extension never saw start (buffered burst,
// missed event ordering); durationMs must still count it.
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	h.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2000 } });
	const rate = parseFloat(rateFrom(render()));
	check("durationMs-only message_end counts (no message_start needed)", Math.abs(rate - 100) / 100 < 0.25, `got ${rate}, expected ~100`);
}

// --- 5f. durationMs on non-assistant messages never affects the accumulator -
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	h.message_end[0]({ message: { role: "toolResult", usage: { output: 999 }, durationMs: 5000 } });
	h.message_end[0]({ message: { role: "user", usage: { output: 999 }, durationMs: 5000 } });
	check("non-assistant durationMs ignored", rateFrom(render()) === "—");
}

// --- 5g. mixed seeding: durationMs and timestamp-gap entries combine --------
// An entry with durationMs must use ONLY that (its ts gap must not double-
// count); legacy entries without it fall back to the ts gap. 1000 tok / 5000 ms
// + 500 tok / 5000 ms = 1500 / 10s = 150 tok/s.
{
	const h = makeInstance();
	const entries = [
		{ type: "message", timestamp: iso(20000), message: { role: "user" } },
		{ type: "message", timestamp: iso(15000), message: { role: "assistant", usage: { output: 1000 }, durationMs: 5000 } },
		{ type: "message", timestamp: iso(10000), message: { role: "assistant", usage: { output: 500 } } },
	];
	const { ctx, render } = makeCtx(entries);
	await h.session_start[0]({}, ctx);
	const r1 = parseFloat(rateFrom(render()));
	await h.session_start[0]({}, ctx);
	const r2 = parseFloat(rateFrom(render()));
	check("mixed seeding combines durationMs + ts-gap entries", Math.abs(r1 - 150) <= 2, `got ${r1}, expected ~150`);
	check("mixed re-seed is idempotent", r1 === r2, `${r1} vs ${r2}`);
}

// --- 5h. the original omlx failure: every stream burst-delivered ------------
// Regression fixture for the 449-vs-94 tok/s bug: three assistant messages
// whose message_start→message_end wall windows are ~0 (the provider delivered
// each finished stream in one burst), with real durations 4s/1s/5s.
// Pre-fix behavior: windows ~0ms → tokens dropped or rate wildly inflated.
// Correct behavior: Σtokens / ΣdurationMs = 1000 / 10s = 100 tok/s.
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	const msgs = [
		{ output: 400, durationMs: 4000 },
		{ output: 100, durationMs: 1000 },
		{ output: 500, durationMs: 5000 },
	];
	for (const m of msgs) {
		h.message_start[0]({ message: { role: "assistant" } });
		h.message_end[0]({ message: { role: "assistant", usage: { output: m.output }, durationMs: m.durationMs } });
	}
	const rate = parseFloat(rateFrom(render()));
	check("burst-delivered session rates from durationMs sum", Math.abs(rate - 100) / 100 < 0.1, `got ${rate}, expected ~100`);
}

// --- 6. layout: all indicators always present ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([], { percent: null, tokens: null });
	await h.session_start[0]({}, ctx);
	const line = render();
	for (const needle of ["↑0", "↓0", "↺ R0", "✎ W0", "◎ CH—", "⚡ — tok/s", "$0.000", "?/1.0M (auto)", "TestModel"]) {
		check(`fresh footer contains ${JSON.stringify(needle)}`, line.includes(needle));
	}
}

// --- 7. context bar: 10 cells, accurate fill, unknown when percent null ---
{
	const h = makeInstance();
	const barFor = async (percent, tokens = 50000) => {
		const inst = makeInstance();
		const { ctx, render } = makeCtx([], { percent, tokens });
		await inst.session_start[0]({}, ctx);
		const m = render().match(/([▄▁]{10})/);
		return m ? m[1] : null;
	};
	check("2.6% -> 1 filled cell", (await barFor(2.6)) === "▄▁▁▁▁▁▁▁▁▁");
	check("45% -> 5 filled cells (round)", (await barFor(45)) === "▄▄▄▄▄▁▁▁▁▁");
	check("95% -> 10 filled cells", (await barFor(95)) === "▄▄▄▄▄▄▄▄▄▄");
	check("unknown percent -> empty bar", (await barFor(null, null)) === "▁▁▁▁▁▁▁▁▁▁");
}

// --- 8. context threshold colors ---
{
	const h = makeInstance();
	const lineFor = async (percent) => {
		const inst = makeInstance();
		const { ctx, render } = makeCtx([], { percent });
		await inst.session_start[0]({}, ctx);
		return render(130, theme);
	};
	const at50 = await lineFor(50);
	const at75 = await lineFor(75);
	const at95 = await lineFor(95);
	check("50% context dim", /\x1b\[2m[^\x1b]*50\.0%/.test(at50));
	check("75% context warning", /\x1b\[33m[^\x1b]*75\.0%/.test(at75));
	check("95% context bold error", /\x1b\[1m\x1b\[31m[^\x1b]*95\.0%/.test(at95));
}

// --- 9. cache-hit-rate colors ---
{
	const h = makeInstance();
	const lineFor = async (cacheRead, cacheWrite) => {
		const inst = makeInstance();
		const entries = [{ type: "message", timestamp: iso(1000), message: { role: "assistant", usage: { input: 10, output: 5, cacheRead, cacheWrite } } }];
		const { ctx, render } = makeCtx(entries);
		await inst.session_start[0]({}, ctx);
		return render(130, theme);
	};
	const high = await lineFor(950, 0);   // 950/(10+950) ≈ 99.0% -> success
	const mid = await lineFor(30, 0);    // 30/(10+30) = 75.0% -> warning
	const low = await lineFor(5, 0);     // 5/(10+5) ≈ 33.3% -> muted
	check("CH 99% -> success color", /\x1b\[32m◎ CH99\./.test(high), high.match(/◎ CH[\d.]+%/)?.[0]);
	check("CH 75% -> warning color", /\x1b\[33m◎ CH75\./.test(mid), mid.match(/◎ CH[\d.]+%/)?.[0]);
	check("CH 33% -> muted color", /\x1b\[90m◎ CH33\./.test(low), low.match(/◎ CH[\d.]+%/)?.[0]);
}

// --- 10. narrow-width truncation (display columns, not character count) ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	const narrow = render(40);
	const { visibleWidth } = await import(join(runtime.piTui, "dist", "index.js"));
	check("narrow width truncates without overflow", visibleWidth(narrow) <= 40, `display width ${visibleWidth(narrow)}`);
}

// --- 11. usage totals accumulate across all entry types ---
{
	const h = makeInstance();
	const entries = [
		{ type: "usage", usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, cost: { total: 0.1 } } },
		{ type: "message", timestamp: iso(5000), message: { role: "assistant", usage: { input: 200, output: 300, cacheRead: 1000, cacheWrite: 500, cost: { total: 0.4 } } } },
		{ type: "message", timestamp: iso(4000), message: { role: "toolResult", usage: { input: 10, output: 0, cacheRead: 200, cost: { total: 0 } } } },
		{ type: "compaction", usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 0.02 } } },
	];
	const { ctx, render } = makeCtx(entries);
	await h.session_start[0]({}, ctx);
	const line = render();
	// input: 100+200+10+5 = 315; output: 50+300+0+5 = 355; cacheRead: 1000+200 = 1200; cacheWrite: 500; cost: 0.52
	check("input totals across entry types", line.includes("↑315"), line.match(/↑[\d.]+k?/)?.[0]);
	check("output totals across entry types", line.includes("↓355"), line.match(/↓[\d.]+k?/)?.[0]);
	check("cacheRead totals", line.includes("↺ R1.2k"), line.match(/↺ R[\d.]+[kM]?/)?.[0]);
	check("cacheWrite totals", line.includes("✎ W500"), line.match(/✎ W[\d.]+k?/)?.[0]);
	check("cost totals", line.includes("$0.520"), line.match(/\$[\d.]+/)?.[0]);
	// CH from the LAST assistant message: 1000/(200+1000+500) = 58.8% -> warning
	check("CH from last assistant message", /\x1b\[33m◎ CH58\.8%/.test(render(130, theme)), line.match(/◎ CH[\d.]+%/)?.[0]);
}

// --- 12. fmtTokens boundaries ---
{
	const h = makeInstance();
	const mk = (usage) => [{ type: "message", timestamp: iso(1000), message: { role: "assistant", usage } }];
	const lineFor = async (usage) => {
		const inst = makeInstance();
		const { ctx, render } = makeCtx(mk(usage));
		await inst.session_start[0]({}, ctx);
		return render();
	};
	check("999 stays plain", (await lineFor({ input: 999, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } })).includes("↑999"));
	check("1000 -> 1.0k", (await lineFor({ input: 1000, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } })).includes("↑1.0k"));
	check("9999 -> 10.0k (built-in parity)", (await lineFor({ input: 9999, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } })).includes("↑10.0k"));
	check("10000 -> 10k", (await lineFor({ input: 10000, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } })).includes("↑10k"));
	check("1.5M cacheRead -> 1.5M", (await lineFor({ input: 0, output: 0, cacheRead: 1500000, cacheWrite: 0, cost: { total: 0 } })).includes("↺ R1.5M"));
}

// --- 13. pwd line: ~-relative path, branch, session name ---
{
	const h = makeInstance();
	const { ctx, renderLines } = makeCtx([], { cwd: join(homedir(), "workspace", "apps", "toolbox"), sessionName: "my session" });
	await h.session_start[0]({}, ctx);
	const pwdLine = renderLines()[0];
	check("cwd shortened to ~ path", pwdLine.includes("~/workspace/apps/toolbox"), pwdLine);
	check("git branch shown", pwdLine.includes("(main)"));
	check("session name shown", pwdLine.includes("• my session"));
}
{
	// cwd outside home stays absolute
	const h = makeInstance();
	const { ctx, renderLines } = makeCtx([], { cwd: "/opt/somewhere" });
	await h.session_start[0]({}, ctx);
	check("cwd outside home stays absolute", renderLines()[0].includes("/opt/somewhere"), renderLines()[0]);
}

// --- 14. extension status line: sorted + sanitized ---
{
	const h = makeInstance();
	const statuses = new Map([
		["z-key", "late\nstatus"],
		["a-key", "first\tstatus"],
	]);
	const { ctx, renderLines } = makeCtx([], { statuses });
	await h.session_start[0]({}, ctx);
	const lines = renderLines();
	check("status line present", lines.length === 3, `lines=${lines.length}`);
	check("statuses sorted by key and sanitized", lines[2] === "first status late status", JSON.stringify(lines[2]));
}

// --- 15. (auto) indicator follows compaction setting ---
{
	const tmp = mkdtempSync(join(tmpdir(), "pi-agent-test-"));
	const savedEnv = process.env.PI_CODING_AGENT_DIR;
	try {
		const lineWith = async (settingsJson) => {
			writeFileSync(join(tmp, "settings.json"), settingsJson);
			process.env.PI_CODING_AGENT_DIR = tmp;
			const inst = makeInstance();
			const { ctx, render } = makeCtx([]);
			await inst.session_start[0]({}, ctx);
			return render();
		};
		check("compaction.enabled=false -> no (auto)", !(await lineWith(JSON.stringify({ compaction: { enabled: false } }))).includes("(auto)"));
		check("compaction.enabled=true -> (auto)", (await lineWith(JSON.stringify({ compaction: { enabled: true } }))).includes("(auto)"));
		check("missing setting -> (auto) default", (await lineWith(JSON.stringify({}))).includes("(auto)"));
		check("unreadable settings -> (auto) default", (await lineWith("not json")).includes("(auto)"));
	} finally {
		if (savedEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedEnv;
		rmSync(tmp, { recursive: true });
	}
}

// --- 16. right-side model variants ---
{
	const h = makeInstance();
	const lineFor = async (opts) => {
		const inst = makeInstance();
		const { ctx, render } = makeCtx([], opts);
		await inst.session_start[0]({}, ctx);
		return render();
	};
	check("reasoning model shows thinking level", (await lineFor({})).includes("TestModel • medium"));
	{
		// explicit undefined bypasses the destructuring default in makeCtx
		const inst = makeInstance();
		const { ctx, render } = makeCtx([]);
		ctx.thinkingLevel = undefined;
		await inst.session_start[0]({}, ctx);
		check("thinking off explicit", render().includes("TestModel • thinking off"));
	}
	check("non-reasoning model has no level suffix", (await lineFor({ model: { id: "NoReason", provider: "p", reasoning: false, contextWindow: 1000000 } })).includes("(p) NoReason") && !(await lineFor({ model: { id: "NoReason", provider: "p", reasoning: false, contextWindow: 1000000 } })).includes("NoReason •"));
	check("single provider -> no provider prefix", (await lineFor({ providerCount: 1 })).includes("TestModel") && !(await lineFor({ providerCount: 1 })).includes("(testprov)"));
	{
		const inst = makeInstance();
		const { ctx, render } = makeCtx([]);
		ctx.model = undefined;
		await inst.session_start[0]({}, ctx);
		check("no model -> no-model", render().includes("no-model"));
	}
}

// --- 17. scan cache invalidates when the session grows ---
{
	const h = makeInstance();
	const entries = [
		{ type: "message", timestamp: iso(2000), message: { role: "assistant", usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } } },
	];
	const { ctx, render } = makeCtx(entries);
	await h.session_start[0]({}, ctx);
	check("initial totals before growth", render().includes("↑10") && render().includes("↓20"));
	entries.push({ type: "message", timestamp: iso(1000), message: { role: "assistant", usage: { input: 5, output: 7, cacheRead: 100, cacheWrite: 0, cost: { total: 0.01 } } } });
	const line = render();
	check("cache invalidates on new entries", line.includes("↑15") && line.includes("↓27") && line.includes("$0.010"), line.slice(0, 60));
}

// --- 18. project settings override user settings for (auto) ---
{
	const proj = mkdtempSync(join(tmpdir(), "pi-proj-test-"));
	const agent = mkdtempSync(join(tmpdir(), "pi-agent-test-"));
	const savedEnv = process.env.PI_CODING_AGENT_DIR;
	try {
		mkdirSync(join(proj, ".pi"), { recursive: true });
		writeFileSync(join(proj, ".pi", "settings.json"), JSON.stringify({ compaction: { enabled: false } }));
		writeFileSync(join(agent, "settings.json"), JSON.stringify({ compaction: { enabled: true } }));
		process.env.PI_CODING_AGENT_DIR = agent;

		const inst = makeInstance();
		const { ctx, render } = makeCtx([], { cwd: proj });
		await inst.session_start[0]({}, ctx);
		check("project compaction.enabled=false overrides user true", !render().includes("(auto)"));

		// user true, project absent -> (auto)
		const inst2 = makeInstance();
		const plain = mkdtempSync(join(tmpdir(), "pi-plain-test-"));
		const { ctx: ctx2, render: render2 } = makeCtx([], { cwd: plain });
		await inst2.session_start[0]({}, ctx2);
		check("user true with no project settings -> (auto)", render2().includes("(auto)"));
		rmSync(plain, { recursive: true });
	} finally {
		if (savedEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedEnv;
		rmSync(proj, { recursive: true });
		rmSync(agent, { recursive: true });
	}
}

// --- 19. render errors degrade gracefully instead of breaking the TUI ---
{
	const inst = makeInstance();
	const { ctx, renderLines } = makeCtx([]);
	await inst.session_start[0]({}, ctx);
	ctx.getContextUsage = () => {
		throw new Error("simulated pi API drift");
	};
	const lines = renderLines();
	check(
		"render error degrades to fallback line",
		lines.length === 1 && lines[0].includes("render error"),
		JSON.stringify(lines[0]),
	);
}

// --- 20. timer: cumulative working time, frozen while idle ---
{
	const parseWorking = (line) => {
		const m = line.match(/([⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏·]) (\d+):(\d{2})/);
		return m ? { glyph: m[1], secs: parseInt(m[2], 10) * 60 + parseInt(m[3], 10) } : null;
	};
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);
	const fresh = parseWorking(render());
	check("fresh session timer shows idle glyph at 0:00", fresh?.glyph === "·" && fresh?.secs === 0, JSON.stringify(fresh));

	h.agent_start[0]({});
	advance(1500);
	const running = parseWorking(render());
	check("run time advances while running", running && running.secs >= 1, JSON.stringify(running));
	check("running glyph is a spinner frame", running && ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"].includes(running.glyph), running?.glyph);

	h.agent_settled[0]({});
	const settled1 = parseWorking(render());
	check("idle glyph after settle", settled1?.glyph === "·", settled1?.glyph);
	advance(2000);
	const stillIdle = parseWorking(render());
	check("timer frozen while idle", stillIdle && settled1 && stillIdle.secs === settled1.secs, `${settled1?.secs}s vs ${stillIdle?.secs}s`);

	h.agent_start[0]({});
	advance(1000);
	h.agent_settled[0]({});
	const cumulative = parseWorking(render());
	check("working time accumulates across runs", cumulative && settled1 && cumulative.secs === settled1.secs + 1, `${settled1?.secs}s -> ${cumulative?.secs}s`);

	// a fresh session resets the timer
	await h.session_shutdown[0]({}, {});
	const h2 = makeInstance();
	const { ctx: ctx2, render: render2 } = makeCtx([]);
	await h2.session_start[0]({}, ctx2);
	const reset = parseWorking(render2());
	check("timer resets on a new session", reset?.glyph === "·" && reset?.secs === 0, JSON.stringify(reset));
}

// --- 21. footerStats settings hide groups ---
{
	const tmp = mkdtempSync(join(tmpdir(), "pi-agent-test-"));
	const savedEnv = process.env.PI_CODING_AGENT_DIR;
	try {
		const lineWith = async (settingsJson) => {
			writeFileSync(join(tmp, "settings.json"), settingsJson);
			process.env.PI_CODING_AGENT_DIR = tmp;
			const inst = makeInstance();
			const { ctx, render } = makeCtx([]);
			await inst.session_start[0]({}, ctx);
			return render();
		};
		const all = await lineWith(JSON.stringify({}));
		check(
			"default shows every group",
			all.includes("↑0") && all.includes("↺ R0") && all.includes("tok/s") && all.includes("$0.000") && /· 0:00/.test(all) && all.includes("(auto)"),
		);
		const noTokens = await lineWith(JSON.stringify({ footerStats: { input: false, output: false } }));
		check("input+output=false hides the token pair", !noTokens.includes("↑") && !noTokens.includes("↓") && noTokens.includes("↺ R0"));
		const noCache = await lineWith(JSON.stringify({ footerStats: { cacheRead: false, cacheWrite: false, cacheHit: false } }));
		check("all cache items false hides the cache group", !noCache.includes("↺") && !noCache.includes("◎ CH") && noCache.includes("↑0"));
		const noPerf = await lineWith(JSON.stringify({ footerStats: { rate: false, timer: false } }));
		check("rate+timer=false hides the performance pair", !noPerf.includes("tok/s") && !/· 0:00/.test(noPerf) && noPerf.includes("$0.000"));
		const onlyCost = await lineWith(JSON.stringify({ footerStats: { input: false, output: false, cacheRead: false, cacheWrite: false, cacheHit: false, rate: false, timer: false, context: false } }));
		check("only cost visible when everything else is off", onlyCost.includes("$0.000") && !onlyCost.includes("↑") && !onlyCost.includes("▄") && !onlyCost.includes("(auto)"));
		const bad = await lineWith("not json");
		check("unreadable settings -> every group default", bad.includes("↑0") && bad.includes("↺ R0"));
		const sepDefault = await lineWith(JSON.stringify({}));
		check("default separator shows dim │ between groups", (sepDefault.match(/│/g) ?? []).length >= 3, sepDefault);
		const sepOff = await lineWith(JSON.stringify({ footerStats: { separator: false } }));
		check("separator=false removes the │ separators", !sepOff.includes("│") && sepOff.includes("↑0") && sepOff.includes("↺ R0"), sepOff);
		const sepBad = await lineWith("{bad json");
		check("malformed settings -> separator default on", (sepBad.match(/│/g) ?? []).length >= 3, sepBad);
	} finally {
		if (savedEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedEnv;
		rmSync(tmp, { recursive: true });
	}
	// project settings override user settings
	{
		const proj = mkdtempSync(join(tmpdir(), "pi-proj-test-"));
		const agent = mkdtempSync(join(tmpdir(), "pi-agent-test2-"));
		const savedEnv2 = process.env.PI_CODING_AGENT_DIR;
		try {
			mkdirSync(join(proj, ".pi"), { recursive: true });
			writeFileSync(join(proj, ".pi", "settings.json"), JSON.stringify({ footerStats: { input: false } }));
			writeFileSync(join(agent, "settings.json"), JSON.stringify({ footerStats: { input: true } }));
			process.env.PI_CODING_AGENT_DIR = agent;
			const inst = makeInstance();
			const { ctx, render } = makeCtx([], { cwd: proj });
			await inst.session_start[0]({}, ctx);
			check("project footerStats overrides user", !render().includes("↑"));
		} finally {
			if (savedEnv2 === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = savedEnv2;
			rmSync(proj, { recursive: true });
			rmSync(agent, { recursive: true });
		}
	}
}
// --- 22. /footer command: toggles, timer mode, theme, persisted state ---
{
	const tmp = mkdtempSync(join(tmpdir(), "pi-agent-test-"));
	const savedEnv = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = tmp;
	const notes = [];
	try {
		const inst = makeInstance();
		const { ctx, render, renderLines } = makeCtx([]);
		await inst.session_start[0]({}, ctx);
		const cmdCtx = {
		ui: { notify: (msg, kind) => notes.push({ msg, kind }), custom: async () => null },
	};
		const cmd = inst.commands.footer;
		check("footer command registered", typeof cmd?.handler === "function");

		await cmd.handler("status", cmdCtx);
		check(
			"status lists groups, timer, theme",
			notes.at(-1).msg.includes("timer: session") && notes.at(-1).msg.includes("theme: default"),
			notes.at(-1).msg,
		);
		const notesBefore = notes.length;
		await cmd.handler(undefined, cmdCtx);
		check("bare /footer with cancel shows nothing", notes.length === notesBefore);

		await cmd.handler("hide cost", cmdCtx);
		check("hide cost drops the $ segment", !render().includes("$0.000"), render());
		const state = JSON.parse(readFileSync(join(tmp, "footer-stats-state.json"), "utf8"));
		check("state file persists the change", state.footerStats.cost === false, JSON.stringify(state.footerStats));

		await cmd.handler("show cost", cmdCtx);
		check("show cost brings it back", render().includes("$0.000"));

		await cmd.handler("hide cacheWrite", cmdCtx);
		check("hide cacheWrite drops only the write segment", !render().includes("✎") && render().includes("↺ R0"));

		await cmd.handler("bogus", cmdCtx);
		check(
			"unknown subcommand errors",
			notes.at(-1).kind === "error" && notes.at(-1).msg.includes("usage"),
			notes.at(-1).msg,
		);

		// timer modes: two runs of ~1s each
		inst.agent_start[0]({});
		advance(1000);
		inst.agent_settled[0]({});
		inst.agent_start[0]({});
		advance(1000);
		inst.agent_settled[0]({});
		check("session mode accumulates", render().includes("· 0:02"), render().match(/· [\d:]+/)?.[0]);
		await cmd.handler("timer response", cmdCtx);
		check("response mode shows last run only", render().includes("· 0:01"), render().match(/· [\d:]+/)?.[0]);

		// theme mono collapses the palette
		await cmd.handler("theme mono", cmdCtx);
		const monoLine = renderLines(130, theme)[1];
		check("mono theme uses no accent color", !monoLine.includes("\x1b[35m"), monoLine.slice(0, 40));

		// a fresh instance reads the persisted state
		const inst2 = makeInstance();
		const { ctx: ctx2, render: render2 } = makeCtx([]);
		await inst2.session_start[0]({}, ctx2);
		check("state survives a restart", !render2().includes("✎") && render2().includes("↺ R0") && render2().includes("$0.000"));

		await cmd.handler("reset", cmdCtx);
		check("reset restores defaults", render().includes("↑0") && notes.at(-1).kind === "info");

		// checkbox menu via ctx.ui.custom
		let menuComp = null;
		let menuClosed = null;
		const keyStub = {
			matches: (data, id) =>
				(data === "\r" && id === "tui.select.confirm") ||
				(data === "\x1b" && id === "tui.select.cancel") ||
				(data === "\x1b[A" && id === "tui.select.up") ||
				(data === "\x1b[B" && id === "tui.select.down"),
		};
		cmdCtx.ui.custom = (factory) => {
			menuClosed = new Promise((resolve) => {
				menuComp = factory({ requestRender() {} }, theme, keyStub, (v) => resolve(v));
			});
			return menuClosed;
		};
		const menuPromise = cmd.handler("", cmdCtx);
		const menuLines = menuComp.render(80).join("\n");
		check(
			"menu renders checkbox rows",
			menuLines.includes("[x] ↑ input") && menuLines.includes("[ ] ✎ cache write") === false && menuLines.includes("timer mode: session"),
			menuLines.slice(0, 80),
		);
		check("menu renders the separator row", menuLines.includes("[x] │ group separator"), menuLines.slice(0, 80));
		menuComp.handleInput(" ");
		check("space toggles input immediately", !render().includes("↑"));
		check("checkbox reflects the new state", menuComp.render(80).join("\n").includes("[ ] ↑ input"));
		menuComp.handleInput("\x1b[B");
		menuComp.handleInput(" ");
		check("second row toggles output", !render().includes("↓"));
		for (let i = 0; i < 8; i++) menuComp.handleInput("\x1b[B");
		menuComp.handleInput(" ");
		const midState = JSON.parse(readFileSync(join(tmp, "footer-stats-state.json"), "utf8"));
		check("timer row cycles the mode", midState.footerStats.timerMode === "response", midState.footerStats.timerMode);
		// the separator row sits after the theme row: two downs past the timer row
		menuComp.handleInput("\x1b[B");
		menuComp.handleInput("\x1b[B");
		menuComp.handleInput(" ");
		const sepState = JSON.parse(readFileSync(join(tmp, "footer-stats-state.json"), "utf8"));
		check("separator row toggles the separators off", sepState.footerStats.separator === false, JSON.stringify(sepState.footerStats));
		check("separator toggle applies live", !render().includes("│"), render());
		menuComp.handleInput(" ");
		check("separator row toggles back on", render().includes("│"), render());
		menuComp.handleInput("\r");
		check("enter closes the menu", (await menuClosed) === null);
		await menuPromise;
		await cmd.handler("reset", cmdCtx);
		check("reset after menu restores defaults", render().includes("↑0") && render().includes("↺ R0"));

	} finally {
		if (savedEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedEnv;
		rmSync(tmp, { recursive: true });
	}
}

// --- 23. provider_stream_event excludes prefill/TTFT & handles buffered streams ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);

	// Empty role-only chunk at stream open must NOT start the decode clock.
	h.before_provider_request[0]({ payload: {} });
	h.provider_stream_event[0]({
		provider: "omlx",
		api: "openai-completions",
		model: "M",
		data: { id: "resp-1", choices: [{ delta: { role: "assistant" } }] },
	});
	// 9000ms prompt prefill / queue wait before the first generated token delta.
	advance(9000);
	h.provider_stream_event[0]({
		provider: "omlx",
		api: "openai-completions",
		model: "M",
		data: { id: "resp-1", choices: [{ delta: { reasoning_content: "think" } }] },
	});
	advance(2000);
	// Trailing usage-only chunk arrives with finish_reason; delta clock ends at last token.
	h.provider_stream_event[0]({
		provider: "omlx",
		api: "openai-completions",
		model: "M",
		data: { id: "resp-1", choices: [{ delta: { content: "answer" } }] },
	});
	advance(500);
	h.provider_stream_event[0]({
		provider: "omlx",
		api: "openai-completions",
		model: "M",
		data: { id: "resp-1", choices: [{ delta: {}, finish_reason: "stop" }], usage: { completion_tokens: 240 } },
	});
	// Even with pi-omlx-picker buffering message_start->message_end to 5ms and durationMs=11500,
	// pure decode time is 2000ms -> 240 / 2.0s = 120 tok/s (not 240 / 11.5s = 20.9 tok/s).
	h.message_start[0]({ message: { role: "assistant" } });
	advance(5);
	h.message_end[0]({
		message: { role: "assistant", responseId: "resp-1", usage: { output: 240 }, durationMs: 11500 },
	});
	const rate = parseFloat(rateFrom(render()));
	check("decode rate excludes prefill/TTFT (got ~120 tok/s)", Math.abs(rate - 120) <= 5, `got ${rate}`);
}

// --- 24. provider_stream_event formats: Anthropic, OpenAI Responses, Google, server timings ---
{
	// Anthropic content_block_delta
	const h1 = makeInstance();
	const c1 = makeCtx([]);
	await h1.session_start[0]({}, c1.ctx);
	h1.before_provider_request[0]({ payload: {} });
	h1.provider_stream_event[0]({ data: { type: "message_start", message: { id: "msg_1" } } });
	advance(5000);
	h1.provider_stream_event[0]({ data: { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } } });
	advance(1000);
	h1.provider_stream_event[0]({ data: { type: "content_block_delta", delta: { type: "text_delta", text: "!" } } });
	h1.message_end[0]({ message: { role: "assistant", responseId: "msg_1", usage: { output: 80 }, durationMs: 6000 } });
	const r1 = parseFloat(rateFrom(c1.render()));
	check("Anthropic content_block_delta excludes prefill", Math.abs(r1 - 80) <= 3, `got ${r1}`);

	// OpenAI Responses *.delta
	const h2 = makeInstance();
	const c2 = makeCtx([]);
	await h2.session_start[0]({}, c2.ctx);
	h2.before_provider_request[0]({ payload: {} });
	h2.provider_stream_event[0]({ data: { type: "response.created", response: { id: "r_1" } } });
	advance(4000);
	h2.provider_stream_event[0]({ data: { type: "response.output_text.delta", delta: "a" } });
	advance(2000);
	h2.provider_stream_event[0]({ data: { type: "response.output_text.delta", delta: "b" } });
	h2.message_end[0]({ message: { role: "assistant", responseId: "r_1", usage: { output: 100 }, durationMs: 6000 } });
	const r2 = parseFloat(rateFrom(c2.render()));
	check("OpenAI Responses *.delta excludes prefill", Math.abs(r2 - 50) <= 3, `got ${r2}`);

	// Google Generative AI candidates[0].content.parts
	const h3 = makeInstance();
	const c3 = makeCtx([]);
	await h3.session_start[0]({}, c3.ctx);
	h3.before_provider_request[0]({ payload: {} });
	advance(3000);
	h3.provider_stream_event[0]({ data: { candidates: [{ content: { parts: [{ text: "one" }] } }] } });
	advance(1000);
	h3.provider_stream_event[0]({ data: { candidates: [{ content: { parts: [{ text: "two" }] } }] } });
	h3.message_end[0]({ message: { role: "assistant", usage: { output: 90 }, durationMs: 4000 } });
	const r3 = parseFloat(rateFrom(c3.render()));
	check("Google candidates parts excludes prefill", Math.abs(r3 - 90) <= 3, `got ${r3}`);

	// Server-reported timings (llama.cpp timings.predicted_ms and Ollama eval_duration ns)
	const h4 = makeInstance();
	const c4 = makeCtx([]);
	await h4.session_start[0]({}, c4.ctx);
	h4.before_provider_request[0]({ payload: {} });
	h4.provider_stream_event[0]({ data: { choices: [{ delta: { content: "a" } }] } });
	advance(100);
	h4.provider_stream_event[0]({ data: { choices: [{ delta: { content: "b" } }], timings: { predicted_ms: 2000 } } });
	h4.message_end[0]({ message: { role: "assistant", usage: { output: 100 }, durationMs: 5000 } });
	const r4 = parseFloat(rateFrom(c4.render()));
	check("llama.cpp timings.predicted_ms overrides client clock", Math.abs(r4 - 50) <= 2, `got ${r4}`);

	const h5 = makeInstance();
	const c5 = makeCtx([]);
	await h5.session_start[0]({}, c5.ctx);
	h5.before_provider_request[0]({ payload: {} });
	h5.provider_stream_event[0]({ data: { eval_duration: 2_500_000_000 } });
	h5.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 5000 } });
	const r5 = parseFloat(rateFrom(c5.render()));
	check("Ollama eval_duration (ns) overrides client clock", Math.abs(r5 - 80) <= 2, `got ${r5}`);
}

// --- 25. burst guards, retry/reissue handling, and message_update fallback ---
{
	const h = makeInstance();
	const { ctx, render } = makeCtx([]);
	await h.session_start[0]({}, ctx);

	// Single delta chunk -> falls back to durationMs
	h.before_provider_request[0]({ payload: {} });
	h.provider_stream_event[0]({ data: { choices: [{ delta: { content: "all" } }] } });
	h.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2000 } });
	check("single delta chunk falls back to durationMs", Math.abs(parseFloat(rateFrom(render())) - 100) <= 2);

	// 8ms multi-chunk TCP burst (<50ms) -> falls back to durationMs
	const h2 = makeInstance();
	const c2 = makeCtx([]);
	await h2.session_start[0]({}, c2.ctx);
	h2.before_provider_request[0]({ payload: {} });
	h2.provider_stream_event[0]({ data: { choices: [{ delta: { content: "a" } }] } });
	advance(8);
	h2.provider_stream_event[0]({ data: { choices: [{ delta: { content: "b" } }] } });
	h2.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2000 } });
	check("sub-50ms multi-chunk burst falls back to durationMs", Math.abs(parseFloat(rateFrom(c2.render())) - 100) <= 2);

	// 60ms high-token burst (>2500 tok/s while durationMs <500 tok/s) -> falls back to durationMs
	const h3 = makeInstance();
	const c3 = makeCtx([]);
	await h3.session_start[0]({}, c3.ctx);
	h3.before_provider_request[0]({ payload: {} });
	h3.provider_stream_event[0]({ data: { choices: [{ delta: { content: "a" } }] } });
	advance(60);
	h3.provider_stream_event[0]({ data: { choices: [{ delta: { content: "b" } }] } });
	h3.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2000 } });
	check("buffered high-token burst falls back to durationMs", Math.abs(parseFloat(rateFrom(c3.render())) - 100) <= 2);

	// Retry/reissue: changed responseId discards attempt 1; mismatched responseId falls back to durationMs
	const h4 = makeInstance();
	const c4 = makeCtx([]);
	await h4.session_start[0]({}, c4.ctx);
	h4.before_provider_request[0]({ payload: {} });
	h4.provider_stream_event[0]({ data: { id: "attempt-1", choices: [{ delta: { content: "x" } }] } });
	advance(5000);
	h4.provider_stream_event[0]({ data: { id: "attempt-2", choices: [{ delta: { content: "y" } }] } });
	advance(1000);
	h4.provider_stream_event[0]({ data: { id: "attempt-2", choices: [{ delta: { content: "z" } }] } });
	h4.message_end[0]({ message: { role: "assistant", responseId: "attempt-2", usage: { output: 100 }, durationMs: 6500 } });
	const r4 = parseFloat(rateFrom(c4.render()));
	check("reissue responseId change discards stale attempt timing", Math.abs(r4 - 100) <= 3, `got ${r4}`);

	const h5 = makeInstance();
	const c5 = makeCtx([]);
	await h5.session_start[0]({}, c5.ctx);
	h5.before_provider_request[0]({ payload: {} });
	h5.provider_stream_event[0]({ data: { id: "other-id", choices: [{ delta: { content: "x" } }] } });
	advance(500);
	h5.provider_stream_event[0]({ data: { id: "other-id", choices: [{ delta: { content: "y" } }] } });
	h5.message_end[0]({ message: { role: "assistant", responseId: "final-id", usage: { output: 200 }, durationMs: 2000 } });
	check("mismatched responseId falls back to durationMs", Math.abs(parseFloat(rateFrom(c5.render())) - 100) <= 2);

	// message_update fallback when provider_stream_event does not fire
	const h6 = makeInstance();
	const c6 = makeCtx([]);
	await h6.session_start[0]({}, c6.ctx);
	h6.message_start[0]({ message: { role: "assistant" } });
	advance(4000);
	h6.message_update[0]({ message: { role: "assistant" }, assistantMessageEvent: { type: "thinking_delta" } });
	advance(2000);
	h6.message_update[0]({ message: { role: "assistant" }, assistantMessageEvent: { type: "text_delta" } });
	h6.message_end[0]({ message: { role: "assistant", usage: { output: 160 }, durationMs: 6000 } });
	const r6 = parseFloat(rateFrom(c6.render()));
	check("message_update fallback excludes prefill", Math.abs(r6 - 80) <= 3, `got ${r6}`);
}

// --- 26. concurrent in-process sessions stay isolated (subagent safety) -----
{
	const mainInst = makeInstance();
	const subInst = makeInstance();
	let mainRenders = 0;
	const mainCtxObj = makeCtx([]);
	const subCtxObj = makeCtx([]);
	await mainInst.session_start[0]({}, mainCtxObj.ctx);
	// Override render target via setFooter to verify main tuiRef survives subagent shutdown.
	let mainFooter = null;
	mainCtxObj.ctx.ui.setFooter = (f) => {
		mainFooter = f({ requestRender() { mainRenders++; } }, plainTheme, {
			getGitBranch: () => "main",
			getExtensionStatuses: () => new Map(),
			onBranchChange: () => () => {},
			getAvailableProviderCount: () => 2,
		});
	};
	await mainInst.session_start[0]({}, mainCtxObj.ctx);

	mainInst.agent_start[0]({});
	mainInst.before_provider_request[0]({ payload: {} });
	mainInst.provider_stream_event[0]({ data: { choices: [{ delta: { content: "a" } }] } });
	advance(2000);
	mainInst.provider_stream_event[0]({ data: { choices: [{ delta: { content: "b" } }] } });
	mainInst.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2500 } });
	mainInst.agent_settled[0]({});

	// Subagent starts, records a different rate/timer, and shuts down.
	await subInst.session_start[0]({}, subCtxObj.ctx);
	subInst.agent_start[0]({});
	advance(5000);
	subInst.message_end[0]({ message: { role: "assistant", usage: { output: 50 }, durationMs: 5000 } });
	subInst.agent_settled[0]({});
	await subInst.session_shutdown[0]({}, {});

	const mainLine = mainFooter.render(130)[1];
	check("main session rate preserved across subagent lifecycle", Math.abs(parseFloat(rateFrom(mainLine)) - 100) <= 2, rateFrom(mainLine));
	check("main session timer preserved across subagent lifecycle", mainLine.includes("· 0:02"), mainLine);
	const rendersBefore = mainRenders;
	mainInst.agent_start[0]({});
	check("main session tuiRef survives subagent shutdown", mainRenders > rendersBefore);
	mainInst.agent_settled[0]({});
}

// --- 27. cache hit preserved on 0-prompt error, negative clock skew, getEntryCount cache, legacy msgTs ---
{
	// 0-prompt errored assistant message must not erase previous CH%
	const h = makeInstance();
	const { ctx, render } = makeCtx([
		{ type: "message", timestamp: iso(2000), message: { role: "assistant", usage: { input: 50, output: 20, cacheRead: 950, cacheWrite: 0 } } },
		{ type: "message", timestamp: iso(1000), message: { role: "assistant", stopReason: "error", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } },
	]);
	await h.session_start[0]({}, ctx);
	check("0-prompt error entry preserves prior cache hit rate", render().includes("◎ CH95.0%"), render());

	// Negative clock skew on running timer must never yield undefined glyph
	h.agent_start[0]({});
	advance(-5000);
	const line = render();
	check("negative clock skew keeps valid spinner glyph and 0:00", /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] 0:00/.test(line), line);
	h.agent_settled[0]({});

	// getEntryCount() cache hit skips getEntries() on repeat renders
	const h2 = makeInstance();
	let getEntriesCalls = 0;
	const entries = [{ type: "message", timestamp: iso(1000), message: { role: "assistant", usage: { input: 10, output: 5, cacheRead: 90, cacheWrite: 0 } } }];
	const c2 = makeCtx(entries);
	c2.ctx.sessionManager.getEntries = () => {
		getEntriesCalls++;
		return entries;
	};
	c2.ctx.sessionManager.getEntryCount = () => entries.length;
	await h2.session_start[0]({}, c2.ctx);
	const callsAfterStart = getEntriesCalls;
	c2.render();
	c2.render();
	c2.render();
	check("repeat renders use getEntryCount() cache without re-copying entries", getEntriesCalls === callsAfterStart + 1, `calls=${getEntriesCalls - callsAfterStart}`);

	// Legacy session_start seeding prefers message.timestamp over prevTs when durationMs is absent
	const h3 = makeInstance();
	const now = Date.now();
	const legacyEntries = [
		{ type: "message", timestamp: new Date(now - 60000).toISOString(), message: { role: "user" } },
		{ type: "message", timestamp: new Date(now).toISOString(), message: { role: "assistant", timestamp: now - 2000, usage: { output: 200 } } },
	];
	const c3 = makeCtx(legacyEntries);
	await h3.session_start[0]({}, c3.ctx);
	check("legacy seeding uses message.timestamp when durationMs absent", Math.abs(parseFloat(rateFrom(c3.render())) - 100) <= 2, rateFrom(c3.render()));
}

// --- 28. hardening: malformed payloads, NaN usage, sessionId cache, narrow provider drop ---
{
	const { visibleWidth } = await import(join(runtime.piTui, "dist", "index.js"));

	// 1. Malformed / throwing provider_stream_event payloads never throw and fall back to durationMs
	const h1 = makeInstance();
	const c1 = makeCtx([]);
	await h1.session_start[0]({}, c1.ctx);
	h1.before_provider_request[0]({ payload: {} });
	const throwingChunk = {
		get choices() {
			throw new Error("bad getter");
		},
	};
	let threw = false;
	try {
		h1.provider_stream_event[0]({ data: null });
		h1.provider_stream_event[0]({ data: 42 });
		h1.provider_stream_event[0]({ data: throwingChunk });
	} catch {
		threw = true;
	}
	h1.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2000 } });
	check("malformed/throwing provider_stream_event payloads do not throw", !threw);
	check("fallback after malformed chunks uses durationMs", Math.abs(parseFloat(rateFrom(c1.render())) - 100) <= 2, rateFrom(c1.render()));

	// 2. Non-finite / negative / string usage fields do not poison totals, CH%, or tok/s
	const h2 = makeInstance();
	const c2 = makeCtx([
		{
			type: "message",
			timestamp: iso(3000),
			message: {
				role: "assistant",
				usage: { input: 20, output: 100, cacheRead: 80, cacheWrite: 0, cost: { total: 0.05 } },
				durationMs: 1000,
			},
		},
		{
			type: "message",
			timestamp: iso(2000),
			message: {
				role: "assistant",
				usage: {
					input: Number.NaN,
					output: Number.POSITIVE_INFINITY,
					cacheRead: -50,
					cacheWrite: "100",
					cost: { total: Number.NaN },
				},
				durationMs: 1000,
			},
		},
	]);
	await h2.session_start[0]({}, c2.ctx);
	h2.message_end[0]({
		message: { role: "assistant", usage: { output: Number.NaN }, durationMs: 1000 },
	});
	const line2 = c2.render();
	check(
		"non-finite/negative usage fields sanitized across scanSession and rate",
		line2.includes("↑20") &&
			line2.includes("↓100") &&
			line2.includes("↺ R80") &&
			line2.includes("✎ W0") &&
			line2.includes("$0.050") &&
			line2.includes("◎ CH80.0%") &&
			!line2.includes("NaN") &&
			Math.abs(parseFloat(rateFrom(line2)) - 100) <= 2,
		line2,
	);

	// 3. Non-assistant message_update events are ignored
	const h3 = makeInstance();
	const c3 = makeCtx([]);
	await h3.session_start[0]({}, c3.ctx);
	h3.message_update[0]({ message: { role: "user" }, assistantMessageEvent: { type: "text_delta" } });
	advance(500);
	h3.message_update[0]({ message: { role: "toolResult" }, assistantMessageEvent: { type: "text_delta" } });
	advance(4000);
	h3.message_end[0]({ message: { role: "assistant", usage: { output: 200 }, durationMs: 2000 } });
	check("non-assistant message_update ignored (uses durationMs 2000 -> 100 tok/s)", Math.abs(parseFloat(rateFrom(c3.render())) - 100) <= 2, rateFrom(c3.render()));

	// 4. Changing sessionManager.getSessionId() invalidates scanCache even with identical leafId/entryCount
	const h4 = makeInstance();
	let activeSid = "sess-a";
	let activeEntries = [
		{ type: "message", timestamp: iso(1000), message: { role: "assistant", usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 } } },
	];
	const c4 = makeCtx(activeEntries);
	c4.ctx.sessionManager.getSessionId = () => activeSid;
	c4.ctx.sessionManager.getEntryCount = () => activeEntries.length;
	c4.ctx.sessionManager.getEntries = () => activeEntries;
	await h4.session_start[0]({}, c4.ctx);
	check("initial sessionId cache renders ↑10", c4.render().includes("↑10"));
	activeSid = "sess-b";
	activeEntries = [
		{ type: "message", timestamp: iso(1000), message: { role: "assistant", usage: { input: 99, output: 10, cacheRead: 0, cacheWrite: 0 } } },
	];
	check("changing sessionId invalidates scanCache", c4.render().includes("↑99"), c4.render());

	// 5. Medium-narrow width drops (provider) prefix so model + thinking stay intact
	const h5 = makeInstance();
	const c5 = makeCtx([], { providerCount: 2 });
	await h5.session_start[0]({}, c5.ctx);
	const fullRight = "(testprov) TestModel • medium";
	const shortRight = "TestModel • medium";
	const wideLine = c5.render(200);
	const leftCompact = wideLine.slice(0, wideLine.indexOf(fullRight)).trimEnd().replace(/ {2,}/g, " ");
	// The compacted line keeps each group boundary's │ separator (one column per
	// boundary). Walk from the compacted width upward until the (provider) prefix
	// no longer fits, so the check is about the drop behavior itself rather than
	// one brittle width guess.
	const baseLeft = visibleWidth(leftCompact);
	let tightWidth = baseLeft;
	for (; tightWidth < baseLeft + 40; tightWidth++) {
		const line = c5.render(tightWidth);
		// Stop at the first width where the provider prefix is dropped but the
		// model still renders in full: that is the drop behavior under test.
		if (!line.includes(fullRight) && line.includes(shortRight)) break;
	}
	const tightLine = c5.render(tightWidth);
	check(
		"tight width drops (provider) prefix instead of truncating model",
		!tightLine.includes("(testprov)") && tightLine.includes(shortRight) && visibleWidth(tightLine) <= tightWidth,
		tightLine,
	);
}

// --- 29. cost accuracy: estimate marker and DeepSeek peak/off-peak repricing ---
{
	const FLASH_PEAK = 1.506; // 1M input + 1M output + 1M cache reads at peak
	const FLASH_OFF = 0.753;  // same usage at off-peak (exactly half)
	const PRO_PEAK = 5.324;
	const PRO_OFF = 2.662;
	const tokenUsage = (input = 1_000_000, output = 1_000_000, cacheRead = 1_000_000) => ({
		input,
		output,
		cacheRead,
		cacheWrite: 0,
	});
	const dsEntry = ({
		timestamp,
		startTimestamp,
		provider = "deepseek",
		model = "deepseek-flash",
		tokens = tokenUsage(),
		costTotal = FLASH_PEAK,
		totalFromProvider = false,
	}) => ({
		type: "message",
		timestamp,
		message: {
			role: "assistant",
			provider,
			model,
			timestamp: startTimestamp === undefined ? Date.parse(timestamp) : startTimestamp,
			usage: { ...tokens, cost: { total: costTotal, totalFromProvider } },
		},
	});
	const lineForEntries = async (entries) => {
		const inst = makeInstance();
		const { ctx, render } = makeCtx(entries);
		await inst.session_start[0]({}, ctx);
		return render(200);
	};
	const costText = (line) => line.match(/≈?\$[\d.]+/)?.[0] ?? null;
	const expectCostLine = async (name, entries, expected) => {
		const line = await lineForEntries(entries);
		const got = costText(line);
		check(name, got === expected, `got ${got}, expected ${expected}`);
	};
	const expectCost = (name, entry, expected) => expectCostLine(name, [entry], expected);

	// Zero-session and zero-cost local entries stay plain, with no estimate marker.
	const fresh = await lineForEntries([]);
	check("zero session shows plain $0.000, no estimate marker", fresh.includes("$0.000") && !fresh.includes("≈"), fresh);
	await expectCost(
		"zero-cost local model entry shows plain $0.000",
		dsEntry({ timestamp: "2026-12-21T05:00:00.000Z", provider: "omlx", model: "Qwen4", costTotal: 0 }),
		"$0.000",
	);

	// Exact UTC boundaries around both DeepSeek peak windows, plus weekdays/weekends.
	const scheduleCases = [
		["2026-12-21T00:00:00.000Z", "≈$0.753", "Monday 00:00 off-peak"],
		["2026-12-21T00:59:59.999Z", "≈$0.753", "Monday 00:59:59.999 off-peak"],
		["2026-12-21T01:00:00.000Z", "≈$1.506", "Monday 01:00:00.000 peak start"],
		["2026-12-21T03:59:59.999Z", "≈$1.506", "Monday 03:59:59.999 peak end"],
		["2026-12-21T04:00:00.000Z", "≈$0.753", "Monday 04:00:00.000 off-peak start"],
		["2026-12-21T05:59:59.999Z", "≈$0.753", "Monday 05:59:59.999 off-peak"],
		["2026-12-21T06:00:00.000Z", "≈$1.506", "Monday 06:00:00.000 peak start"],
		["2026-12-21T09:59:59.999Z", "≈$1.506", "Monday 09:59:59.999 peak end"],
		["2026-12-21T10:00:00.000Z", "≈$0.753", "Monday 10:00:00.000 off-peak start"],
		["2026-12-25T02:00:00.000Z", "≈$1.506", "Friday peak"],
		["2026-12-26T02:00:00.000Z", "≈$0.753", "Saturday off-peak"],
		["2026-12-27T07:00:00.000Z", "≈$0.753", "Sunday off-peak"],
		["2026-12-28T02:00:00.000Z", "≈$1.506", "Monday peak after weekend"],
	];
	for (const [ts, expected, label] of scheduleCases) {
		await expectCost(`DeepSeek schedule: ${label}`, dsEntry({ timestamp: ts }), expected);
	}

	// Chinese public holidays are off-peak in full, including weekdays inside a peak window.
	// A make-up workday that falls on a weekend is still a weekend and stays off-peak.
	// Unknown holiday years default to peak inside peak windows, never to a guessed discount.
	const holidayCases = [
		["2026-10-01T02:00:00.000Z", "≈$0.753", "2026 National Day Thursday"],
		["2026-10-08T02:00:00.000Z", "≈$1.506", "2026 first Thursday after National Day"],
		["2026-09-25T02:00:00.000Z", "≈$0.753", "2026 Mid-Autumn Friday"],
		["2026-10-10T02:00:00.000Z", "≈$0.753", "2026 make-up workday on Saturday"],
		["2027-01-01T02:00:00.000Z", "≈$0.753", "2027 New Year Friday"],
		["2027-02-08T02:00:00.000Z", "≈$0.753", "2027 Spring Festival Monday"],
		["2027-02-15T02:00:00.000Z", "≈$1.506", "2027 Monday after Spring Festival"],
		["2027-06-09T02:00:00.000Z", "≈$0.753", "2027 Dragon Boat Wednesday"],
		["2027-06-10T02:00:00.000Z", "≈$1.506", "2027 Thursday after Dragon Boat"],
		["2027-10-07T02:00:00.000Z", "≈$0.753", "2027 National Day Thursday"],
		["2027-10-08T02:00:00.000Z", "≈$1.506", "2027 Friday after National Day"],
		["2028-01-03T02:00:00.000Z", "≈$1.506", "unknown holiday year defaults to peak"],
		["2028-01-03T05:00:00.000Z", "≈$0.753", "unknown holiday year outside peak window"],
	];
	for (const [ts, expected, label] of holidayCases) {
		await expectCost(`DeepSeek holiday: ${label}`, dsEntry({ timestamp: ts }), expected);
	}

	// Boundary-crossing requests keep the stored peak estimate because DeepSeek
	// does not document whether request start or completion picks the rate.
	await expectCost(
		"DeepSeek boundary-crossing off-peak -> peak stays at peak",
		dsEntry({ timestamp: "2026-12-21T01:00:00.500Z", startTimestamp: Date.parse("2026-12-21T00:59:59.500Z") }),
		"≈$1.506",
	);
	await expectCost(
		"DeepSeek boundary-crossing peak -> off-peak stays at peak",
		dsEntry({ timestamp: "2026-12-21T04:00:00.500Z", startTimestamp: Date.parse("2026-12-21T03:59:59.500Z") }),
		"≈$1.506",
	);
	await expectCost(
		"DeepSeek request wholly off-peak discounts",
		dsEntry({ timestamp: "2026-12-21T04:00:01.000Z", startTimestamp: Date.parse("2026-12-21T04:00:00.000Z") }),
		"≈$0.753",
	);

	// Pricing cutover is 2026-08-16 16:00 UTC; earlier history is left untouched.
	await expectCost(
		"DeepSeek pre-cutover entry keeps stored cost",
		dsEntry({ timestamp: "2026-08-16T15:59:59.000Z" }),
		"≈$1.506",
	);
	await expectCost(
		"DeepSeek at cutover uses off-peak schedule",
		dsEntry({ timestamp: "2026-08-16T16:00:00.000Z" }),
		"≈$0.753",
	);

	// Per-model rates and alias normalization.
	const offPeakTs = "2026-12-21T05:00:00.000Z";
	const peakTs = "2026-12-21T02:00:00.000Z";
	await expectCost("DeepSeek v4-pro off-peak rates", dsEntry({ timestamp: offPeakTs, model: "deepseek-v4-pro", costTotal: PRO_PEAK }), "≈$2.662");
	await expectCost("DeepSeek v4-pro peak rates", dsEntry({ timestamp: peakTs, model: "deepseek-v4-pro", costTotal: PRO_PEAK }), "≈$5.324");
	check("sanity: v4-pro off-peak is half peak", Math.abs(PRO_OFF - PRO_PEAK / 2) < 1e-9);
	await expectCost("DeepSeek legacy v4-flash alias uses flash rates", dsEntry({ timestamp: offPeakTs, model: "deepseek-v4-flash" }), "≈$0.753");
	await expectCost("DeepSeek legacy vision alias uses flash rates", dsEntry({ timestamp: offPeakTs, model: "deepseek-v4-flash-vision-exp" }), "≈$0.753");
	await expectCost("DeepSeek [1m] suffix normalizes for off-peak", dsEntry({ timestamp: offPeakTs, model: "deepseek-flash[1m]" }), "≈$0.753");
	await expectCost("DeepSeek model name is case-insensitive", dsEntry({ timestamp: offPeakTs, model: "DeepSeek-Flash" }), "≈$0.753");
	await expectCost("DeepSeek unknown model keeps stored estimate", dsEntry({ timestamp: offPeakTs, model: "deepseek-chat", costTotal: 0.5 }), "≈$0.500");
	await expectCost(
		"DeepSeek legacy entry without totalFromProvider still reprices",
		dsEntry({ timestamp: offPeakTs, totalFromProvider: undefined }),
		"≈$0.753",
	);

	// Mixed peak and off-peak messages in one session sum to the adjusted total.
	await expectCostLine(
		"mixed peak + off-peak messages sum with the off-peak discount applied once",
		[dsEntry({ timestamp: peakTs }), dsEntry({ timestamp: offPeakTs })],
		"≈$2.259",
	);

	// Catalog mismatch or an already-repriced stored value must never be halved blindly.
	await expectCost("DeepSeek catalog mismatch skips discount", dsEntry({ timestamp: offPeakTs, costTotal: 2.5 }), "≈$2.500");
	await expectCost("DeepSeek already-discounted stored cost is not halved twice", dsEntry({ timestamp: offPeakTs, costTotal: FLASH_OFF }), "≈$0.753");

	// Provider-reported costs are exact; local estimates are marked ≈.
	const exactOpenRouter = {
		type: "message",
		timestamp: offPeakTs,
		message: {
			role: "assistant",
			provider: "openrouter",
			model: "deepseek/deepseek-v4.1-flash-1214",
			timestamp: Date.parse(offPeakTs),
			usage: { ...tokenUsage(), cost: { total: 0.05, totalFromProvider: true } },
		},
	};
	await expectCostLine("OpenRouter provider-reported cost is exact, no estimate marker", [exactOpenRouter], "$0.050");
	await expectCost("DeepSeek direct provider-reported cost is exact", dsEntry({ timestamp: offPeakTs, costTotal: 0.05, totalFromProvider: true }), "$0.050");
	const anthropicEntry = {
		type: "message",
		timestamp: offPeakTs,
		message: {
			role: "assistant",
			provider: "anthropic",
			model: "claude-opus-5-5",
			usage: { ...tokenUsage(1000, 1000, 5000), cost: { total: 0.4, totalFromProvider: false } },
		},
	};
	await expectCostLine("non-DeepSeek local estimate shows ≈ marker", [anthropicEntry], "≈$0.400");
	await expectCostLine("mixed provider-reported + estimate totals show ≈ marker", [exactOpenRouter, anthropicEntry], "≈$0.450");
	await expectCostLine(
		"legacy entry without totalFromProvider is marked estimated",
		[{ type: "usage", usage: { input: 10, output: 10, cost: { total: 0.02 } } }],
		"≈$0.020",
	);

	// Malformed timestamps/usage never throw, poison totals, or produce a discount.
	await expectCost(
		"DeepSeek invalid timestamps keep stored estimate",
		dsEntry({ timestamp: "not-a-date", startTimestamp: "also-not-a-date" }),
		"≈$1.506",
	);
	await expectCost(
		"DeepSeek missing timestamp keeps stored estimate",
		dsEntry({ timestamp: undefined, startTimestamp: undefined }),
		"≈$1.506",
	);
	await expectCost(
		"DeepSeek out-of-range timestamp keeps stored estimate",
		dsEntry({ timestamp: 1e20 }),
		"≈$1.506",
	);
	await expectCost(
		"DeepSeek malformed usage stays finite and zero",
		dsEntry({
			timestamp: offPeakTs,
			tokens: { input: Number.NaN, output: Number.POSITIVE_INFINITY, cacheRead: -5, cacheWrite: "bad" },
			costTotal: Number.NaN,
		}),
		"$0.000",
	);

	// The estimate marker must occupy one display column for width math.
	{
		const { visibleWidth } = await import(join(runtime.piTui, "dist", "index.js"));
		check("estimate marker ≈ has single-column display width", visibleWidth("≈") === 1, String(visibleWidth("≈")));
	}

	// /footer status exposes the estimate policy and schedule verification dates.
	{
		const inst = makeInstance();
		const { ctx } = makeCtx([]);
		await inst.session_start[0]({}, ctx);
		let status = "";
		await inst.commands.footer.handler("status", {
			ui: {
				notify: (msg) => {
					status = msg;
				},
				custom: async () => null,
			},
		});
		check(
			"status reports estimate marker and DeepSeek pricing verification",
			status.includes("≈ marks estimates") &&
				status.includes("DeepSeek off-peak schedule verified 2026-12-17") &&
				status.includes("CN holidays 2026-2027"),
			status,
		);
	}
}

clearTimeout(watchdog);
rmSync(SUITE_AGENT_DIR, { recursive: true, force: true });
console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);