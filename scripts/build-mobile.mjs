#!/usr/bin/env node
/**
 * Static export for Capacitor (iOS) builds.
 *
 * Next.js cannot statically export a POST API route. This script temporarily moves
 * app/api aside, builds the static app into out/, and always restores the route.
 * The mobile app calls a hosted parser when NEXT_PUBLIC_PARSE_API_URL is set, and
 * otherwise uses the built-in offline parser.
 */
import { mkdir, rename, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = path.join(root, "app", "api");
const tempDir = path.join(root, ".api-route-temp");
const shareTargetDir = path.join(root, "app", "share-target");
const tempShareTargetDir = path.join(root, ".share-target-route-temp");
const apiTestFile = path.join(root, "tests", "api.test.ts");
const tempTestDir = path.join(root, ".api-route-temp-tests");
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");

async function exists(target) {
  try {
    await import("node:fs/promises").then((fs) => fs.access(target));
    return true;
  } catch {
    return false;
  }
}

let moved = false;
let movedShareTarget = false;
let movedTest = false;
let exitCode = 0;

try {
  await rm(tempDir, { recursive: true, force: true });
  await rm(tempShareTargetDir, { recursive: true, force: true });
  await rm(tempTestDir, { recursive: true, force: true });
  await rm(path.join(root, "out"), { recursive: true, force: true });
  if (await exists(apiDir)) {
    await rename(apiDir, tempDir);
    moved = true;
  }
  // The share-target route handles POST shares online; static export uses the service worker.
  if (await exists(shareTargetDir)) {
    await rename(shareTargetDir, tempShareTargetDir);
    movedShareTarget = true;
  }
  // The API test imports the route that is moved aside for the static export.
  if (await exists(apiTestFile)) {
    await mkdir(tempTestDir, { recursive: true });
    await rename(apiTestFile, path.join(tempTestDir, "api.test.ts"));
    movedTest = true;
  }
  console.log("Building static Daystack bundle for Capacitor…");
  const result = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      STATIC_EXPORT: "1",
      NEXT_PUBLIC_STATIC_BUILD: "1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  exitCode = result.status ?? 1;
  if (exitCode === 0) {
    console.log("\nStatic bundle ready in ./out");
    console.log("Next: npx cap sync ios");
  }
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  if (movedTest) {
    try {
      await mkdir(path.join(root, "tests"), { recursive: true });
      await rename(path.join(tempTestDir, "api.test.ts"), apiTestFile);
      await rm(tempTestDir, { recursive: true, force: true });
    } catch (error) {
      console.error("Could not restore tests/api.test.ts. Move it back from .api-route-temp-tests.", error);
      exitCode = 1;
    }
  }
  if (movedShareTarget) {
    try {
      await rename(tempShareTargetDir, shareTargetDir);
    } catch (error) {
      console.error("Could not restore app/share-target. Move .share-target-route-temp back to app/share-target.", error);
      exitCode = 1;
    }
  }
  if (moved) {
    try {
      await rename(tempDir, apiDir);
    } catch (error) {
      console.error("Could not restore app/api. Move .api-route-temp back to app/api.", error);
      exitCode = 1;
    }
  }
}

process.exit(exitCode);
