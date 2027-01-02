import { describe, expect, it } from "vitest";
import {
  addScriptHashes,
  inlineScriptHashes,
  normalizeManifestCode,
  patchNextServerCode,
  patchTurbopackRuntimeCode,
} from "@/scripts/prepare-open-next.mjs";

const RUNTIME_SAMPLE = `function loadChunkAsync(chunkData) {
  entry = requireChunk(chunkPath, sourceModuleId);
  ensured = Promise.resolve(ensuring).then(() => requireChunk(chunkPath, sourceModuleId));
}
function requireChunk(chunkPath, sourceModuleId) {
  const chunkModules = require(resolved);
  return loadedChunk;
}
function requireChunk(chunkPath) {
  return require("/chunk.js");
}
`;

describe("patchTurbopackRuntimeCode", () => {
  it("renames the native loader and leaves the appended switch alone", () => {
    const { code, patched } = patchTurbopackRuntimeCode(RUNTIME_SAMPLE);
    expect(patched).toBe(true);
    expect(code).toContain("function requireRuntimeChunk(chunkPath, sourceModuleId)");
    expect(code.match(/requireRuntimeChunk\(chunkPath, sourceModuleId\)/g)).toHaveLength(3);
    expect(code).not.toContain("function requireChunk(chunkPath, sourceModuleId)");
    expect(code).toContain("function requireChunk(chunkPath)");
  });

  it("does not patch an already patched runtime twice", () => {
    const first = patchTurbopackRuntimeCode(RUNTIME_SAMPLE);
    const second = patchTurbopackRuntimeCode(first.code);
    expect(second.patched).toBe(false);
    expect(second.code).toBe(first.code);
  });

  it("throws when the expected native loader references are missing or incomplete", () => {
    expect(() => patchTurbopackRuntimeCode("function loadChunkAsync() { return 1; }")).toThrow(/Expected 3/);
    expect(() =>
      patchTurbopackRuntimeCode("function requireChunk(chunkPath, sourceModuleId) {}"),
    ).toThrow(/found 1/);
  });
});

describe("normalizeManifestCode", () => {
  it("turns an IIFE manifest into direct assignments and rejects a missing manifest", () => {
    const code = normalizeManifestCode(
      `(() => { globalThis.__RSC_MANIFEST = { "/search/page": { clientModules: { "[project]/x": { id: 1 } } } }; })();`,
    );
    expect(code).toContain('globalThis.__RSC_MANIFEST["/search/page"]=');
    expect(code).not.toContain("(() =>");
    expect(() => normalizeManifestCode("(() => {})();")).toThrow(/did not set globalThis.__RSC_MANIFEST/);
  });
});

describe("patchNextServerCode", () => {
  const server = `class NextNodeServer {
    getMiddlewareConfig() {
        const manifest = require("functions-config-manifest.json");
        return manifest.functions["/_middleware"];
    }
    async loadNodeMiddleware() {
        return undefined;
    }
}
`;

  it("stubs the middleware config lookup and leaves unrelated servers unpatched", () => {
    const { code, patched } = patchNextServerCode(server);
    expect(patched).toBe(true);
    expect(code).toContain("return undefined;");
    expect(code).not.toContain('require("functions-config-manifest.json")');
    expect(patchNextServerCode("class NextNodeServer {}")).toEqual({
      code: "class NextNodeServer {}",
      patched: false,
    });
  });
});

describe("inline script hashes", () => {
  it("covers scripts without a src, and replaces old hashes", () => {
    const hashes = inlineScriptHashes('<script src="/a.js" async=""></script><script>alert(1)</script><script id="x">alert(1)</script>');
    expect(hashes).toEqual(Array(2).fill("'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='"));
    const policy = addScriptHashes("default-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'self'", ["'sha256-old='"]);
    expect(addScriptHashes(policy, ["'sha256-new='"])).toBe("default-src 'self'; script-src 'self' 'unsafe-inline' 'sha256-new='; img-src 'self'");
  });
});
