#!/usr/bin/env node
/**
 * Post-build compatibility step for the Freebuff Sites OpenNext Worker.
 *
 * 1. Next 16.5 Turbopack emits page_client-reference-manifest.js as an IIFE with local
 *    chunk helper functions. OpenNext's load-manifest plugin extracts large values with
 *    AST matching and expects plain JSON data. Rewriting each manifest as a direct
 *    globalThis.__RSC_MANIFEST assignment keeps the exact data in the expected format.
 * 2. Next 16.5 moved a dynamic require of functions-config-manifest.json into
 *    NextNodeServer#getMiddlewareConfig(), which workerd cannot run. OpenNext runs
 *    middleware outside NextNodeServer, so stub the method in the standalone build copy
 *    that OpenNext bundles (the same fix shipped in OpenNext 1.20.20).
 */
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverDirs = [
  path.join(root, ".next", "server"),
  path.join(root, ".next", "standalone", ".next", "server"),
];
const standaloneNextServer = path.join(
  root,
  ".next",
  "standalone",
  "node_modules",
  "next",
  "dist",
  "server",
  "next-server.js",
);

async function findManifests(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findManifests(full)));
    } else if (entry.isFile() && entry.name.endsWith("_client-reference-manifest.js")) {
      files.push(full);
    }
  }
  return files;
}

export function normalizeManifestCode(code) {
  const sandbox = {};
  vm.runInNewContext(code, sandbox, { timeout: 2000 });
  const manifest = sandbox.__RSC_MANIFEST;
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Manifest did not set globalThis.__RSC_MANIFEST.");
  }
  const lines = ["globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});"];
  for (const [key, value] of Object.entries(manifest)) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Manifest entry ${key} is not an object.`);
    }
    lines.push(`globalThis.__RSC_MANIFEST[${JSON.stringify(key)}]=${JSON.stringify(value)};`);
  }
  return lines.join("\n");
}

const GET_MIDDLEWARE_CONFIG_RE =
  /    getMiddlewareConfig\(\) \{[\s\S]*?\n    \}\n(?=    async loadNodeMiddleware\(\) \{)/;

export function patchNextServerCode(code) {
  if (!code.includes("getMiddlewareConfig()")) return { code, patched: false };
  const replacement = [
    "    getMiddlewareConfig() {",
    "        // Patched by scripts/prepare-open-next.mjs: middleware runs outside NextNodeServer,",
    "        // and the dynamic require of functions-config-manifest.json fails in workerd.",
    "        return undefined;",
    "    }",
    "",
  ].join("\n");
  if (!GET_MIDDLEWARE_CONFIG_RE.test(code)) {
    throw new Error("Could not locate the getMiddlewareConfig method in next-server.js.");
  }
  return { code: code.replace(GET_MIDDLEWARE_CONFIG_RE, replacement), patched: true };
}

async function main() {
  let normalized = 0;
  for (const serverDir of serverDirs) {
    const appDir = path.join(serverDir, "app");
    const files = await findManifests(serverDir);
    for (const file of files) {
      const before = await readFile(file, "utf8");
      const after = normalizeManifestCode(before);
      if (after !== before) await writeFile(file, after);
      const relative = path.relative(appDir, file).replaceAll(path.sep, "/");
      const key = `/${relative.replace(/_client-reference-manifest\.js$/, "")}`;
      if (!after.includes(`globalThis.__RSC_MANIFEST[${JSON.stringify(key)}]`)) {
        throw new Error(`Normalized manifest ${file} is missing expected key ${key}.`);
      }
      normalized += 1;
    }
  }
  console.log(
    normalized === 0
      ? "No client-reference manifests found; nothing to normalize."
      : `Normalized ${normalized} client-reference manifests.`,
  );

  if (!existsSync(standaloneNextServer)) {
    console.log("No standalone next-server.js found; skipping middleware patch.");
    return;
  }
  const before = await readFile(standaloneNextServer, "utf8");
  const { code, patched } = patchNextServerCode(before);
  if (patched) await writeFile(standaloneNextServer, code);
  console.log(patched ? "Stubbed getMiddlewareConfig in standalone next-server.js." : "Standalone next-server.js already patched.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
