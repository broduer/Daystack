export function normalizeManifestCode(code: string): string;
export function patchNextServerCode(code: string): { code: string; patched: boolean };
export function patchTurbopackRuntimeCode(code: string): { code: string; patched: boolean };
export function inlineScriptHashes(html: string): string[];
export function addScriptHashes(policy: string, hashes: string[]): string;
