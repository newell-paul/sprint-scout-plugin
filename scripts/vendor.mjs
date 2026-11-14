// Copies the SprintScout source files the bundle needs into vendor/sprint-scout,
// so the plugin builds without a sibling checkout. Re-run after SprintScout changes.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const FILES = [
  "LICENSE",
  "packages/contracts/src/index.ts",
  "packages/analysis/src/index.ts",
  "packages/analysis/src/ride-effect.ts",
  "packages/analysis/src/track-stretch.ts",
  "packages/application/src/gpx.ts",
  "packages/application/src/open-meteo-fetch.ts",
  "packages/application/src/route-wind.ts",
  "packages/application/src/shelter.ts",
];

const ss = resolve(process.env.SPRINT_SCOUT ?? "../sprint-scout");
if (!existsSync(`${ss}/packages/analysis/src/index.ts`))
  throw new Error(`No SprintScout checkout at ${ss}; set SPRINT_SCOUT.`);

const out = resolve("vendor/sprint-scout");
rmSync(out, { recursive: true, force: true });
for (const f of FILES) {
  mkdirSync(dirname(`${out}/${f}`), { recursive: true });
  copyFileSync(`${ss}/${f}`, `${out}/${f}`);
}

const git = (...args) => execFileSync("git", ["-C", ss, ...args], { encoding: "utf8" }).trim();
const dirty = git("status", "--porcelain", "--", ...FILES);
writeFileSync(
  `${out}/SOURCE.md`,
  `Copied from https://github.com/newell-paul/sprint-scout at commit ${git("rev-parse", "HEAD")}` +
    `${dirty ? " (with uncommitted changes)" : ""} by scripts/vendor.mjs. MIT licence, see LICENSE.\n` +
    `Do not edit here; change SprintScout and re-run \`pnpm vendor\`.\n`,
);
console.log(`vendored ${FILES.length} files from ${ss}`);
