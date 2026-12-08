// Where a per-account device copy lives and how it is written. Shared by botMemory.mjs, myStyle.mjs and myStyleCandidates.mjs.
//   <root>/<sha256(server) 16 hex>/<userId>/   (root is e.g. <app data>/botmem; inside accountScope.mjs' wipe list)
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** () => the account's copy folder, or '' while signed out or without a root. */
export function accountCopyDir({ me, root, server }) {
  return () => {
    const who = me();
    const base = root?.();
    if (!who || !base) return '';
    return join(base, createHash('sha256').update(String(server?.() || '')).digest('hex').slice(0, 16), String(who.userId));
  };
}

/** Write a file the way a crash cannot leave it half-written: folder 0700, temp file 0600, then rename. */
export function writeAtomic0600(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}
