// Local policy data is independent of the display language. Never return the matched text.
import policy from './moderation.json' with { type: 'json' };
import { sniffImageBytes } from './imageBytes.mjs';

const rules = Object.entries(policy).map(([reason, { ko, en }]) => ({
  code: 'blocked_' + reason, ko: new RegExp(ko), en: new RegExp(en),
}));

function textIssue(text) {
  const words = text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ');
  const compact = /[\p{Script=Hangul}]/u.test(words) ? words.replaceAll(' ', '') : '';
  return rules.find(({ ko, en }) => ko.test(compact) || en.test(words))?.code;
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

// Decode incrementally so a 20 MiB log never needs a full second string copy.
// Keep enough context across chunks for phrases split at a byte or word boundary.
function fileTextIssue(bytes) {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const decoder = new TextDecoder(bom);
  const step = 64 * 1024;
  let tail = '';
  for (let i = 0; i < bytes.length; i += step) {
    const part = tail + decoder.decode(bytes.subarray(i, i + step), { stream: i + step < bytes.length });
    const issue = textIssue(part);
    if (issue) return issue;
    tail = part.slice(-256);
  }
}

export function attachmentIssue(name, mime, bytes) {
  const filename = String(name ?? '').normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').replace(/[.\s]+$/, '');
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
      (!type || type === 'application/octet-stream') && !bytes.subarray(0, 4096).includes(0)) {
    return fileTextIssue(bytes);
  }
}
