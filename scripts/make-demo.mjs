#!/usr/bin/env node
/**
 * Generate demo.svg from the REAL footer component output.
 *
 * Runs extensions/footer-stats.ts through its actual render path (mock
 * ctx/theme/footerData), captures the ANSI-colored lines it produces, and
 * converts them to SVG tspans — so the README image is guaranteed to match
 * the shipped code's layout, spacing, and segment order.
 *
 * Usage:
 *   node scripts/make-demo.mjs                 # built-in mock numbers
 *   node scripts/make-demo.mjs <session.jsonl> # real totals + seeded tok/s from a session
 *   node scripts/make-demo.mjs "$PI_SESSION_FILE"
 *
 * Output: demo.svg (repo root). Regenerate after footer changes.
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync } from "node:fs";
import { join, dirname } from "node:path";
import { execSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// --- resolve the pi runtime (same strategy as the test suite, condensed) ---
function resolveRuntime() {
	const candidates = [];
	if (process.env.FOOTER_STATS_TEST_MODULES) candidates.push(process.env.FOOTER_STATS_TEST_MODULES);
	const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
	const releasesDir = join(agentDir, "install", "releases");
	try {
		const v = readFileSync(join(agentDir, "install", "current-version"), "utf8").trim();
		candidates.push(join(releasesDir, v, "node_modules"));
	} catch {
		try {
			const vs = readdirSync(releasesDir).sort();
			if (vs.length) candidates.push(join(releasesDir, vs[vs.length - 1], "node_modules"));
		} catch {}
	}
	try {
		const g = execSync("npm root -g", { encoding: "utf8" }).trim().split("\n").pop();
		candidates.push(g, join(g, "@earendil-works", "pi-coding-agent", "node_modules"));
	} catch {}
	const find = (rel) => candidates.map((c) => join(c, rel)).find((p) => existsSync(p));
	const jiti = find("jiti");
	const pca = find("@earendil-works/pi-coding-agent");
	const tui = find("@earendil-works/pi-tui");
	if (!jiti || !pca || !tui) throw new Error("pi runtime not found (jiti / pi-coding-agent / pi-tui)");
	return { jiti, pca, tui };
}

const rt = resolveRuntime();

// Hermetic settings: never pick up the developer's real settings or state.
process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-footer-demo-"));
const { createJiti } = await import(join(rt.jiti, "lib", "jiti.mjs"));
const jiti = createJiti(import.meta.url, {
	alias: {
		"@earendil-works/pi-coding-agent": join(rt.pca, "dist", "index.js"),
		"@earendil-works/pi-tui": join(rt.tui, "dist", "index.js"),
	},
});
const mod = await jiti.import(join(ROOT, "extensions", "footer-stats.ts"));

// --- data: real session (if given) or mock ---------------------------------

const sessionArg = process.argv[2];
let entries = [];

if (sessionArg) {
	entries = readFileSync(sessionArg, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
} else {
	const now = Date.now();
	const iso = (ms) => new Date(now - ms).toISOString();
	// A realistic local-model session: big cache reads, no cache writes, no
	// catalog pricing, ~60-100 tok/s generation, small context share.
	// Totals: ↑10.1k ↓5.4k ↺ R650k ✎ W0 ◎ CH98.5% ⚡~77 tok/s $0.000 ~2.5%/1.0M
	entries = [
		{ type: "message", timestamp: iso(120000), message: { role: "user" } },
		{ type: "message", timestamp: iso(95000), message: { role: "assistant", usage: { input: 9000, output: 2400, cacheRead: 300000, cacheWrite: 0, cost: { total: 0 } } } },
		{ type: "message", timestamp: iso(90000), message: { role: "toolResult", usage: { input: 300, cacheRead: 120000, cost: { total: 0 } } } },
		{ type: "message", timestamp: iso(70000), message: { role: "assistant", usage: { input: 150, output: 1600, cacheRead: 103700, cacheWrite: 0, cost: { total: 0 } } } },
		{ type: "message", timestamp: iso(65000), message: { role: "toolResult", usage: { input: 250, cacheRead: 100000, cost: { total: 0 } } } },
		{ type: "message", timestamp: iso(40000), message: { role: "assistant", usage: { input: 400, output: 1400, cacheRead: 26300, cacheWrite: 0, cost: { total: 0 } } } },
	];
}

// context usage estimate from the last assistant message (mirrors pi's math)
const lastAssistant = [...entries].reverse().find((e) => e.type === "message" && e.message?.role === "assistant");
const u = lastAssistant?.message?.usage ?? { input: 0, cacheRead: 0, cacheWrite: 0 };
const contextTokens = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
const contextWindow = 1048576;
const percent = (contextTokens / contextWindow) * 100;

// --- render through the REAL component ------------------------------------

const handlers = {};
mod.default({
	on(name, fn) { (handlers[name] ??= []).push(fn); },
	registerCommand() {},
});

// theme emitting real ANSI SGR codes (semantic name -> code, as pi themes do)
const CODE = { accent: 35, success: 32, warning: 33, error: 31, muted: 90, dim: 2, bashMode: 36, mdLink: 34 };
const theme = {
	fg: (color, text) => `\x1b[${CODE[color] ?? 0}m${text}\x1b[0m`,
	bold: (text) => `\x1b[1m${text}\x1b[22m`,
};

const cwd = join(homedir(), "workspace", "apps", "toolbox");
let factory = null;
const ctx = {
	hasUI: true,
	cwd,
	model: { id: "Qwen4-35B-A3B-oQ4e-mtp", provider: "omlx", reasoning: true, contextWindow },
	thinkingLevel: "medium",
	sessionManager: { getEntries: () => entries, getSessionName: () => undefined },
	getContextUsage: () => ({ tokens: contextTokens, contextWindow, percent }),
	ui: { setFooter: (f) => { factory = f; } },
};
await handlers.session_start[0]({}, ctx);
if (!factory) throw new Error("extension did not install a footer");

// Render the working timer mid-run: agent_start opens the run, then advance the
// clock for the render only, so the timer shows a realistic in-progress duration
// instead of 0:00. session_shutdown afterwards stops both tickers so the script
// exits.
await handlers.agent_start[0]({});
const demoClock = Date.now();
const realDateNow = Date.now;
Date.now = () => demoClock + 42_000;

const comp = factory({ requestRender() {} }, theme, {
	getGitBranch: () => "main",
	getExtensionStatuses: () => new Map(),
	onBranchChange: () => () => {},
	getAvailableProviderCount: () => 2,
});
const footerLines = comp.render(1400);

Date.now = realDateNow;
await handlers.agent_settled[0]({});
await handlers.session_shutdown[0]({}, {});

// --- ANSI -> SVG ------------------------------------------------------------

const HEX = { 35: "#a78bfa", 32: "#56d364", 33: "#e3b341", 31: "#f85149", 90: "#768390", 2: "#8a8fa3", 36: "#63d9a8", 34: "#58a6ff" };
const DIM = "#8a8fa3";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function lineToSvg(text, x, y) {
	let out = "";
	let fill = DIM;
	let bold = false;
	let buf = "";
	const flush = () => {
		if (buf) out += `<tspan fill="${fill}"${bold ? ' font-weight="bold"' : ""}>${esc(buf)}</tspan>`;
		buf = "";
	};
	let i = 0;
	while (i < text.length) {
		if (text[i] === "\x1b" && text[i + 1] === "[") {
			// Emit the text accumulated under the current style BEFORE switching,
			// otherwise a trailing reset (\x1b[0m) collapses the whole line to one
			// dim tspan and the colors are lost.
			flush();
			const end = text.indexOf("m", i);
			for (const c of text.slice(i + 2, end).split(";")) {
				if (c === "1") bold = true;
				else if (c === "22") bold = false;
				else if (c === "0") { fill = DIM; bold = false; }
				else if (HEX[c]) fill = HEX[c];
			}
			i = end + 1;
		} else {
			buf += text[i];
			i += 1;
		}
	}
	flush();
	return `<text x="${x}" y="${y}" xml:space="preserve">${out}</text>`;
}

const legend = [
	[26, 120, "#a78bfa", "↑ input tokens"],
	[480, 120, "#56d364", "↓ output tokens"],
	[950, 120, "#768390", "↺ cache reads"],
	[26, 170, "#e3b341", "✎ cache writes"],
	[480, 170, "#56d364", "◎ cache-hit rate"],
	[950, 170, "#63d9a8", "⚡ session tok/s"],
	[26, 220, "#58a6ff", "$ session cost"],
	[480, 220, "#a78bfa", "⠋ run timer"],
	[950, 220, "#8a8fa3", "▄▁ context bar · 1%/cell"],
];

const svg = [
	`<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="260" viewBox="0 0 1400 260" role="img" aria-label="pi footer-stats example footer with color legend">`,
	`  <!-- Generated by scripts/make-demo.mjs from the real footer component output. Do not edit by hand. -->`,
	`  <rect width="1400" height="260" rx="8" fill="#23232e"/>`,
	`  <g font-family="Menlo, Monaco, Consolas, 'DejaVu Sans Mono', monospace" font-size="14">`,
	`    ${lineToSvg(footerLines[0], 18, 34)}`,
	`    ${lineToSvg(footerLines[1], 18, 66)}`,
	`  </g>`,
	`  <line x1="18" y1="96" x2="1382" y2="96" stroke="#3a3a48" stroke-width="1"/>`,
	`  <g font-family="Menlo, Monaco, Consolas, 'DejaVu Sans Mono', monospace" font-size="15">`,
	...legend.map(([cx, cy, color, label]) => `    <circle cx="${cx}" cy="${cy}" r="6" fill="${color}"/>\n    <text x="${cx + 16}" y="${cy + 5}" fill="#e6e6f0">${esc(label)}</text>`),
	`  </g>`,
	`</svg>`,
	"",
].join("\n");

writeFileSync(join(ROOT, "demo.svg"), svg);
console.log("wrote demo.svg");
console.log("footer lines rendered:");
for (const l of footerLines) console.log("  " + l.replace(/\x1b\[[0-9;]*m/g, ""));