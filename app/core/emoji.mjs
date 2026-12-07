// RGI emoji validation shared by Mac, mobile, and server-facing clients.
// Unicode property escapes with the v flag recognize ZWJ sequences, skin tones,
// flags, keycaps, and other extended grapheme emoji as a single value.
let rgiEmoji;
try { rgiEmoji = new RegExp('^\\p{RGI_Emoji}$', 'v'); } catch { rgiEmoji = null; }
const fallbackEmoji = /\p{Extended_Pictographic}/u;

export function isEmoji(value) {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  if (rgiEmoji) return rgiEmoji.test(value);
  return fallbackEmoji.test(value) && !/[\\p{Letter}\\p{Number}]/u.test(value);
}

export function emojiSearchText(value) {
  return typeof value === 'string' ? value.normalize('NFKC').toLocaleLowerCase() : '';
}
