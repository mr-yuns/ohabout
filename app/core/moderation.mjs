// Local policy data is independent of the display language. Never return the matched text.
import policy from './moderation.json' with { type: 'json' };
import { sniffImageBytes } from './imageBytes.mjs';

const rules = Object.entries(policy).map(([reason, { ko, en }]) => ({
  code: 'blocked_' + reason, ko: new RegExp(ko), en: new RegExp(en),
}));

function textIssue(text, tail, more = false) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ');
  const words = tail ? (tail.words + normalized).replace(/ +/g, ' ') : normalized;
  const compact = tail?.compact || /[\p{Script=Hangul}]/u.test(normalized)
    ? (tail?.compact ?? '') + normalized.replaceAll(' ', '') : '';
  if (tail) {
    // Keep normalized context so whitespace cannot push an unfinished match out of the overlap.
    // Preserve the left word boundary when the overlap begins in the middle of a word.
    tail.words = (words.length > 256 && /\w/.test(words.at(-257)) ? 'x' : '') + words.slice(-256);
    tail.compact = compact.slice(-256);
  }
  const matches = (rule, value) => {
    const match = rule.exec(value);
    // A chunk ending in "you" might continue as "your". Recheck with the next chunk.
    return match && (!more || match.index + match[0].length < value.length);
  };
  return rules.find(({ ko, en }) => matches(ko, compact) || matches(en, words))?.code;
}

// Only called on the final, structured outgoing message, never on history or abuse reports.
export function messageIssue(value) {
  if (typeof value === 'string') return textIssue(value);
  if (value && typeof value === 'object') {
    for (const field of Object.values(value)) {
      const issue = messageIssue(field);
      if (issue) return issue;
    }
  }
}

const imageExt = { png: 'png', jpeg: 'jpeg', jpg: 'jpeg', gif: 'gif', webp: 'webp', heic: 'heic', heif: 'heif' };
const imageTypes = new Set(Object.values(imageExt).map((type) => 'image/' + type));
const decoy = /\.(?:png|jpe?g|gif|webp|heic|heif|pdf|txt|md|csv|docx?|xlsx?|pptx?|zip|mp[34])\s*$/;
const executable = /\.\s*(?:exe|com|scr|msi|apk|dmg|app|pkg|cmd|bat|lnk)$/;

function utf16Encoding(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
}

// Decode incrementally so a 20 MiB log never needs a full second string copy.
// Keep enough context across chunks for phrases split at a byte or word boundary.
function fileTextIssue(bytes) {
  const decoder = new TextDecoder(utf16Encoding(bytes) ?? 'utf-8');
  const step = 64 * 1024;
  const tail = { words: '', compact: '' };
  for (let i = 0; i < bytes.length; i += step) {
    const more = i + step < bytes.length;
    const part = decoder.decode(bytes.subarray(i, i + step), { stream: more });
    const issue = textIssue(part, tail, more);
    if (issue) return issue;
  }
}

export function attachmentIssue(name, mime, bytes) {
  const filename = String(name ?? '').normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').replace(/(?<![.\s])[.\s]+$/, '');
  const type = String(mime ?? '').split(';')[0].trim().toLowerCase();
  const issue = textIssue(filename);
  if (issue) return issue;
  const stem = filename.slice(0, filename.lastIndexOf('.'));
  if (executable.test(filename) && (decoy.test(stem) || /[\u202d\u202e]/.test(name))) return 'blocked_disguise';
  const ext = filename.split('.').pop();
  const expected = filename.includes('.') && Object.hasOwn(imageExt, ext) && 'image/' + imageExt[ext];
  if (expected || imageTypes.has(type)) {
    const actual = sniffImageBytes(bytes);
    const matches = (label) => actual === label || (['image/heic', 'image/heif'].includes(actual) && ['image/heic', 'image/heif'].includes(label));
    if ((expected && !matches(expected)) || (imageTypes.has(type) && !matches(type))) return 'blocked_image';
  } else if (type.startsWith('text/') || /\.(?:txt|md|csv|tsv|log|jsonl?|xml|html?|svg|ya?ml)$/.test(filename) ||
      (!type || type === 'application/octet-stream') && (utf16Encoding(bytes) || !bytes.subarray(0, 4096).includes(0))) {
    return fileTextIssue(bytes);
  }
}
