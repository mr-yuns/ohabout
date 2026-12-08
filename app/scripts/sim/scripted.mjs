// Flow simulator: scripted click check (pieces 1-4) — the pure parts.
// A fixed list of steps is clicked through the real app windows by visible control names (no persona model). Each step records an
// excerpt of the screen (redacted), what was expected and what was seen, how long it took, and a status: pass | fail | unchecked.
// The overall verdict fails closed: any unchecked (or missing, or unknown) step means the run is not a pass.
//
//   stepVerdict(record) -> 'pass' | 'fail' | 'unchecked'
//   runVerdict(records, expectedIds) -> { status: 'pass' | 'fail' | 'unchecked', counts, missing }
//   redact(text, { secrets, emails, home }) -> text with secrets, email addresses and the home folder hidden
//   excerpt(text, { max, ...redactOptions }) -> a short redacted excerpt for the record

export const STATUSES = ['pass', 'fail', 'unchecked'];
export const EXCERPT_MAX = 600;

/** One step's status; anything that is not a known status (missing, misspelled) counts as unchecked. */
export function stepVerdict(record) {
  const s = record?.status;
  return STATUSES.includes(s) ? s : 'unchecked';
}

/**
 * The run's verdict. fail wins over unchecked, unchecked wins over pass. A step listed in expectedIds with no record is missing and
 * makes the run unchecked; an empty run is unchecked, never a pass.
 */
export function runVerdict(records, expectedIds = []) {
  const list = Array.isArray(records) ? records : [];
  const counts = { pass: 0, fail: 0, unchecked: 0 };
  for (const r of list) counts[stepVerdict(r)] += 1;
  const seen = new Set(list.map((r) => r?.id));
  const missing = (expectedIds || []).filter((id) => !seen.has(id));
  counts.unchecked += missing.length;
  const status = counts.fail > 0 ? 'fail' : counts.unchecked > 0 || counts.pass === 0 ? 'unchecked' : 'pass';
  return { status, counts, missing };
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const HIDDEN = { secret: '(secret)', email: '(email)', home: '~' };

/** Hides secret values (4+ characters, longest first), email addresses and the home folder path. */
export function redact(text, { secrets = [], emails = true, home = process.env.HOME || '' } = {}) {
  let out = String(text ?? '');
  for (const s of [...secrets].filter((x) => typeof x === 'string' && x.length >= 4).sort((a, b) => b.length - a.length)) out = out.split(s).join(HIDDEN.secret);
  if (home && home.length > 1) out = out.split(home).join(HIDDEN.home);
  if (emails) out = out.replace(EMAIL_RE, HIDDEN.email);
  return out;
}

/** A redacted excerpt: the first `max` characters after redaction, whitespace runs folded. */
export function excerpt(text, { max = EXCERPT_MAX, ...o } = {}) {
  const t = redact(text, o).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}
