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
 * 3. Next 16.5's Turbopack runtime declares requireChunk(chunkPath, sourceModuleId) to load
 *    chunks and return a Promise. OpenNext 1.20.12 appends its own requireChunk(chunkPath)
 *    switch for inlining chunks; the later declaration shadows the native function and returns
 *    module exports instead of a Promise. On a cache miss (cold R2 after deploy), React SSR
 *    calls loadChunkAsync and then .then() on that non-Promise, so the first page request
 *    returns 500. Rename the native function and its two loadChunkAsync calls to
 *    requireRuntimeChunk so OpenNext's appended switch keeps the name requireChunk. Upstream
 *    fixed this in OpenNext 1.20.20 by naming the appended switch requireInlinedChunk.
 * 4. The content security policy allows only the inline scripts that Next wrote into the built
 *    pages. Their hashes are known after the build, so they are added to the policy here.
 */
import { createHash } from "node:crypto";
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

async function findFiles(dir, predicate) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findFiles(full, predicate)));
    } else if (entry.isFile() && predicate(entry.name)) {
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

const RUNTIME_CHUNK_REF = /\brequireChunk(?=\s*\(\s*chunkPath\s*,\s*sourceModuleId\s*\))/g;
const RUNTIME_CHUNK_DECLARATION = /function\s+requireRuntimeChunk\s*\(\s*chunkPath\s*,\s*sourceModuleId\s*\)/;

/**
 * Keep Next 16.5's native requireChunk out of the way of OpenNext 1.20.12's appended
 * requireChunk(chunkPath) switch. Without this rename, loadChunkAsync receives chunk exports
 * instead of the loadedChunk Promise and React fails with "...then is not a function" on every
 * on-demand render.
 */
export function patchTurbopackRuntimeCode(code) {
  if (RUNTIME_CHUNK_DECLARATION.test(code)) {
    return { code, patched: false };
  }
  const matches = code.match(RUNTIME_CHUNK_REF) ?? [];
  if (matches.length !== 3) {
    throw new Error(
      `Expected 3 requireChunk(chunkPath, sourceModuleId) references in the Turbopack runtime, found ${matches.length}.`,
    );
  }
  return { code: code.replace(RUNTIME_CHUNK_REF, "requireRuntimeChunk"), patched: true };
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

/** CSP hashes of every inline script in a page. Scripts with a src are covered by 'self'. */
export function inlineScriptHashes(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((match) => !/\ssrc\s*=/i.test(match[1]) && match[2] !== "")
    .map((match) => `'sha256-${createHash("sha256").update(match[2], "utf8").digest("base64")}'`);
}

/** Puts the hashes in script-src. Running it again replaces the old ones. */
export function addScriptHashes(policy, hashes) {
  return policy.replace(/script-src [^;]*/, (rule) => [rule.replace(/ 'sha256-[^']+'/g, ""), ...hashes].join(" "));
}

async function addHashesToPolicy() {
  const pages = await findFiles(path.join(root, ".next", "server", "app"), (name) => name.endsWith(".html"));
  const hashes = new Set();
  for (const page of pages) for (const hash of inlineScriptHashes(await readFile(page, "utf8"))) hashes.add(hash);
  let changed = 0;
  for (const dir of [".next", path.join(".next", "standalone", ".next")]) {
    const file = path.join(root, dir, "routes-manifest.json");
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(await readFile(file, "utf8"));
    const rules = (manifest.headers ?? []).flatMap((entry) => entry.headers).filter((header) => header.key === "Content-Security-Policy");
    for (const rule of rules) rule.value = addScriptHashes(rule.value, [...hashes].sort());
    if (rules.length > 0) {
      await writeFile(file, JSON.stringify(manifest));
      changed += 1;
    }
  }
  if (changed === 0 || hashes.size === 0) {
    if (process.env.STATIC_EXPORT === "1") return;
    throw new Error("No content security policy or no inline scripts found; the script hashes were not added.");
  }
  console.log(`Added ${hashes.size} inline script hashes from ${pages.length} pages to ${changed} content security policies.`);
}

async function main() {
  let normalized = 0;
  for (const serverDir of serverDirs) {
    const appDir = path.join(serverDir, "app");
    const files = await findFiles(serverDir, (name) => name.endsWith("_client-reference-manifest.js"));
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
  } else {
    const before = await readFile(standaloneNextServer, "utf8");
    const { code, patched } = patchNextServerCode(before);
    if (patched) await writeFile(standaloneNextServer, code);
    console.log(patched ? "Stubbed getMiddlewareConfig in standalone next-server.js." : "Standalone next-server.js already patched.");
  }

  await addHashesToPolicy();

  let runtimeFiles = 0;
  let patchedRuntimes = 0;
  for (const serverDir of serverDirs) {
    const runtimes = await findFiles(
      path.join(serverDir, "chunks"),
      (name) => name === "[turbopack]_runtime.js",
    );
    for (const file of runtimes) {
      runtimeFiles += 1;
      const before = await readFile(file, "utf8");
      const { code, patched } = patchTurbopackRuntimeCode(before);
      if (patched) {
        await writeFile(file, code);
        patchedRuntimes += 1;
      }
    }
  }
  if (runtimeFiles === 0) {
    if (process.env.STATIC_EXPORT === "1") {
      console.log("No Turbopack runtimes found for the static export; skipping chunk loader patch.");
    } else {
      throw new Error("No Turbopack runtime files found; the Next 16.5 chunk loader patch did not run.");
    }
  } else {
    console.log(
      `Patched ${patchedRuntimes} of ${runtimeFiles} Turbopack runtime${runtimeFiles === 1 ? "" : "s"} for the Next 16.5 chunk loader.`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
