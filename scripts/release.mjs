#!/usr/bin/env node
/**
 * One-command release flow for pi-footer-stats.
 *
 * Usage:
 *   node scripts/release.mjs <version|patch|minor|major> [--dry-run]
 *
 * What it does (in order):
 *   1. Preflight: clean tree on main, synced with origin, gh/npm authenticated,
 *      tag not taken, version strictly greater than current
 *   2. Runs the test suite (hard gate)
 *   3. Requires a CHANGELOG.md section for the new version and extracts it
 *      as the GitHub Release notes
 *   4. Bumps package.json, commits, tags, pushes branch + tag
 *   5. Creates the GitHub Release
 *   6. Publishes to npm, then polls until the version is live
 *      (npm's staged-publishing validation can take a minute or two)
 *
 * --dry-run performs steps 1-3 and prints the plan without touching anything.
 */

import { execSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const ROOT = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const versionArg = args.find((a) => !a.startsWith("--"));

const sh = (cmd, opts = {}) =>
	execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const shOk = (cmd) => {
	try {
		sh(cmd);
		return true;
	} catch {
		return false;
	}
};

const fail = (msg) => {
	console.error(`\n✖ ${msg}`);
	process.exit(1);
};
const step = (msg) => console.log(`\n▸ ${msg}`);

// --- 0. args ---------------------------------------------------------------

if (!versionArg) fail("usage: node scripts/release.mjs <version|patch|minor|major> [--dry-run]");
if (!/^(patch|minor|major)$/.test(versionArg) && !/^\d+\.\d+\.\d+$/.test(versionArg))
	fail(`invalid version or bump type: ${versionArg} (expected X.Y.Z, patch, minor, or major)`);

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const current = pkg.version;

const parse = (v) => v.split(".").map(Number);
const isNewer = (a, b) => {
	const [aj, am, ap] = parse(a);
	const [bj, bm, bp] = parse(b);
	return aj > bj || (aj === bj && (am > bm || (am === bm && ap > bp)));
};

let next = versionArg;
if (/^(patch|minor|major)$/.test(versionArg)) {
	const [j, m, p] = parse(current);
	next =
		versionArg === "major" ? `${j + 1}.0.0`
		: versionArg === "minor" ? `${j}.${m + 1}.0`
		: `${j}.${m}.${p + 1}`;
}
if (!isNewer(next, current)) fail(`version ${next} must be greater than current ${current}`);

const tag = `v${next}`;

// --- 1. preflight ----------------------------------------------------------

step("Preflight");
if (!shOk("git --version")) fail("git not found");
if (!shOk("gh --version")) fail("gh CLI not found");
if (!shOk("gh auth status")) fail("gh not authenticated, run: gh auth login");
if (!shOk("npm whoami")) {
	// Not authenticated: open the interactive npm login (browser flow) right
	// here instead of bailing, so the release continues after the login. The
	// child needs the real stdio: the sh() helper pipes it, and the browser
	// flow prompts/URL must reach the terminal.
	console.log("  npm not authenticated, opening npm login (a browser window will open)");
	execSync("npm login", { cwd: ROOT, stdio: "inherit" });
	if (!shOk("npm whoami")) fail("npm login did not complete, run: npm login");
}

const branch = sh("git rev-parse --abbrev-ref HEAD");
if (branch !== "main") fail(`must be on main (currently on ${branch})`);
if (sh("git status --porcelain") !== "") fail("working tree is not clean, commit or stash first");
sh("git fetch -q origin");
const local = sh("git rev-parse HEAD");
const remote = sh("git rev-parse origin/main");
if (local !== remote) fail("local main is not synced with origin/main, push or pull first");
if (shOk(`git rev-parse ${tag}`)) fail(`tag ${tag} already exists`);
console.log(`  releasing ${pkg.name} ${current} → ${next} (tag ${tag})`);

// --- 2. test gate ----------------------------------------------------------

step("Running test suite");
try {
	sh("node tests/footer-stats.test.mjs");
	console.log("  tests passed");
} catch (e) {
	fail(`test suite failed:\n${e.stdout || e.message}\n${e.stderr || ""}`);
}

// --- 3. changelog ----------------------------------------------------------

step("Checking CHANGELOG");
const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
const headingRe = new RegExp(`^## \\[${next.replace(/\./g, "\\.")}\\][^\\n]*$`, "m");
const headingMatch = changelog.match(headingRe);
if (!headingMatch) {
	fail(
		`CHANGELOG.md has no section for ${next}.\n` +
			`Add one first, e.g.:\n\n` +
			`## [${next}] - YYYY-MM-DD\n\n` +
			`### Added\n- ...\n`,
	);
}
const sectionStart = headingMatch.index;
const after = changelog.slice(sectionStart + headingMatch[0].length);
const nextHeading = after.search(/^## /m);
const section = (nextHeading === -1 ? after : after.slice(0, nextHeading)).trim();
if (!section) fail(`CHANGELOG section for ${next} is empty`);
console.log(`  found changelog section (${section.split("\n").length} lines)`);

if (dryRun) {
	step("Dry run, would now:");
	console.log(`  4. npm version ${next} (no git tag), commit "chore(release): ${tag}", tag ${tag}`);
	console.log("  5. git push origin main --tags");
	console.log(`  6. gh release create ${tag} --title "${tag}" --notes-file <changelog section>`);
	console.log("  7. npm publish, poll until live");
	console.log("\n✔ dry run complete: nothing was changed");
	process.exit(0);
}

// --- 4. version bump + commit + tag ----------------------------------------

step(`Bumping version to ${next}`);
sh(`npm version ${next} --no-git-tag-version`);
sh("git add package.json");
sh(`git commit -q -m "chore(release): ${tag}"`);
sh(`git tag ${tag}`);

step("Pushing branch and tag");
sh("git push -q origin main");
sh("git push -q origin --tags");

// --- 5. GitHub Release -----------------------------------------------------

step(`Creating GitHub Release ${tag}`);
const notesDir = mkdtempSync(join(tmpdir(), "release-notes-"));
const notesFile = join(notesDir, "notes.md");
writeFileSync(notesFile, `## ${pkg.name} ${next}\n\n${section}\n`);
try {
	sh(`gh release create ${tag} --title "${tag}" --notes-file "${notesFile}"`);
	console.log("  GitHub Release created");
} finally {
	rmSync(notesDir, { recursive: true, force: true });
}

// --- 6. npm publish + validation wait --------------------------------------

step("Publishing to npm");
let published = false;
try {
	// Inherited stdio: if the account requires 2FA, npm's web auth flow opens
	// a browser mid-publish and waits, which a piped child could never finish.
	execSync("npm publish", { cwd: ROOT, stdio: "inherit" });
	published = true;
} catch (e) {
	fail(
		"npm publish failed (git tag and GitHub Release are already created).\n" +
			"Retry in an interactive terminal:\n" +
			`  cd ${ROOT} && npm publish\n` +
			"Then verify: npm view " + pkg.name + " version",
	);
}

if (published) {
	step("Waiting for npm validation to complete");
	const deadline = Date.now() + 5 * 60 * 1000;
	let latest = "";
	while (Date.now() < deadline) {
		try {
			latest = sh(`npm view ${pkg.name} dist-tags.latest`);
		} catch {
			latest = "";
		}
		if (latest === next) break;
		process.stdout.write(`  latest=${latest || "?"}, validating...`);
		await new Promise((r) => setTimeout(r, 20000));
		console.log("\r" + " ".repeat(50) + "\r");
	}
	if (latest === next) {
		console.log(`\n✔ ${pkg.name}@${next} is live`);
		console.log(`  npm:    npm view ${pkg.name} version`);
		console.log(`  github: https://github.com/${sh("git config --get remote.origin.url").replace(/\.git$/, "").split("github.com:")[1] || "ssa17/pi-footer-stats"}/releases/tag/${tag}`);
		console.log(`  install: pi install npm:${pkg.name}`);
	} else {
		console.log(`\n⚠ publish accepted but latest is still "${latest}". Validation may still be running.`);
		console.log(`  Check with: npm view ${pkg.name} dist-tags`);
	}
}