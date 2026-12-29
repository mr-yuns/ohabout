// Flow simulator checkpoint: everything a run needs to continue with the same people after an interruption
// (per-person history and step counters, twist status, the temp server's db path and port, the window profile folders).
// The runner saves it after every round; `run.mjs --resume` loads it. A run that was interrupted never counts as finished.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CHECKPOINT_FILE = 'checkpoint.json';

/** Writes <out>/checkpoint.json atomically (temp file + rename), so a crash mid-write keeps the previous checkpoint. */
export function saveCheckpoint(out, cp) {
  const file = join(out, CHECKPOINT_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(cp, null, 1));
  renameSync(tmp, file);
}

/** The saved checkpoint, or null when there is none. A broken file throws (never silently start over). */
export function loadCheckpoint(out) {
  const file = join(out, CHECKPOINT_FILE);
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`checkpoint ${file} is not readable: ${e.message}`); }
}
