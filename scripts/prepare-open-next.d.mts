export function normalizeManifestCode(code: string): string;
export function patchNextServerCode(code: string): { code: string; patched: boolean };
export function patchTurbopackRuntimeCode(code: string): { code: string; patched: boolean };
