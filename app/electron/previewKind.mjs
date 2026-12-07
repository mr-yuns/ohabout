import { t } from '../core/i18n/index.mjs';
// 첨부를 어떤 방식으로 미리 볼지 정합니다(파일·네트워크를 쓰지 않는 순수 함수).
// - 이미지(png·jpeg·gif·webp): 그림으로
// - PDF: 쪽마다 그림으로 바꿔서(문서 안의 스크립트가 실행될 일이 없게)
// - 텍스트 계열(txt·md·csv·json·로그·코드): 글자 그대로
// - 그 밖: 미리 보지 않고 이름·크기와 "내려받기"만

export const TEXT_PREVIEW_MAX = 200 * 1024; // 텍스트는 앞 200KB 까지만 보여 줍니다.
export const PDF_PREVIEW_PAGES = 10; // PDF는 앞 10쪽까지만 보여 줍니다.

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
// html·svg·xml 도 글자 그대로만 보여 줍니다(화면에 그리지 않음).
const TEXT_EXT = new Set([
  'txt', 'text', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'log', 'yml', 'yaml', 'xml', 'html', 'htm', 'svg', 'css', 'scss', 'less',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'vue', 'svelte', 'java', 'kt', 'kts', 'groovy', 'gradle', 'scala', 'py', 'rb', 'php', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'swift', 'm',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'sql', 'toml', 'ini', 'conf', 'cfg', 'properties', 'env', 'diff', 'patch', 'tf', 'proto', 'graphql', 'lua', 'r', 'pl', 'dart', 'tex', 'rst', 'adoc',
]);
const TEXT_NAMES = new Set(['dockerfile', 'makefile', 'readme', 'license', 'changelog', '.gitignore', '.env', '.editorconfig', '.npmrc']);
const TEXT_MIME = new Set(['application/json', 'application/xml', 'application/x-yaml', 'application/yaml', 'application/javascript', 'application/x-sh', 'application/sql', 'application/toml', 'application/x-ndjson']);

export function extOf(name) {
  const base = String(name ?? '').split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * 이름과 종류(mime)로 미리보기 방식을 정합니다.
 * @returns {'image'|'pdf'|'text'|'none'}
 */
export function previewKind({ name = '', mime = '' } = {}) {
  const type = String(mime || '').toLowerCase().split(';')[0].trim();
  const ext = extOf(name);
  const base = (String(name ?? '').split(/[\\/]/).pop() || '').toLowerCase();
  const unknown = !type || type === 'application/octet-stream';
  if (IMAGE_MIME.has(type) || (unknown && IMAGE_EXT.has(ext))) return 'image';
  if (type === 'application/pdf' || (unknown && ext === 'pdf')) return 'pdf';
  // 종류를 이미지·PDF 라고 했는데 위에서 걸리지 않은 것(svg·tiff 등)은 이름으로 다시 봅니다.
  if (TEXT_EXT.has(ext) || TEXT_NAMES.has(base)) return 'text';
  if (type.startsWith('text/') || TEXT_MIME.has(type)) return 'text';
  return 'none';
}

// 파일 앞부분으로 실제 이미지 종류를 확인합니다(이름·종류 표기를 믿지 않음). 이미지가 아니면 null.
export function sniffImage(bytes) {
  const b = bytes || [];
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

// PDF 는 "%PDF-" 로 시작합니다.
export function isPdf(bytes) {
  const b = bytes || [];
  return b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;
}

/**
 * 텍스트 미리보기: 앞부분만 글자로 바꿉니다. 글자가 아닌 파일(0 바이트가 섞인 파일)은 binary 로 알립니다.
 * 인코딩: 맨 앞의 BOM 으로 UTF-8·UTF-16LE·UTF-16BE 를 먼저 가립니다(UTF-16 은 0 바이트가 많아 0 바이트 검사를 하지 않음).
 * BOM 이 없으면 UTF-8 로 엄격하게 읽어 보고, 맞지 않으면 한국어 Windows 에서 만든 파일이 많은 EUC-KR(CP949)로 다시 읽습니다.
 * @returns {{ text: string, truncated: boolean, binary: boolean, encoding?: string, note?: string }} encoding·note: UTF-8 이 아닐 때만
 */
export function textPreview(bytes, max = TEXT_PREVIEW_MAX) {
  const all = bytes || new Uint8Array(0);
  const part = (from, to) => (all.subarray ? all.subarray(from, to) : Uint8Array.from(all.slice(from, to)));
  const bom = all[0] === 0xef && all[1] === 0xbb && all[2] === 0xbf ? ['utf-8', 3]
    : all[0] === 0xff && all[1] === 0xfe ? ['utf-16le', 2]
    : all[0] === 0xfe && all[1] === 0xff ? ['utf-16be', 2] : null;
  const skip = bom ? bom[1] : 0;
  const wide = !!bom && bom[0] !== 'utf-8';
  if (!wide) for (const v of part(skip, Math.min(all.length, skip + 8192))) if (v === 0) return { text: '', truncated: false, binary: true };
  const truncated = all.length > max;
  const cut = part(skip, truncated ? max : all.length);
  // 자른 자리에서 글자가 반쯤 잘렸으면 그 글자는 뺍니다(stream: 끝의 덜 된 글자를 내지 않음).
  const decode = (encoding, fatal = false) => new TextDecoder(encoding, { fatal, ignoreBOM: true }).decode(cut, { stream: truncated });
  let encoding = bom ? bom[0] : 'utf-8';
  let text;
  if (bom) text = decode(encoding);
  else {
    try { text = decode('utf-8', true); } catch {
      // UTF-8 로 읽히지 않으면 EUC-KR(CP949)로 읽어 보되, 그래도 깨지는 글자가 있으면(잘못된 바이트 한두 개·Latin-1·바이너리)
      // 파일 전체를 EUC-KR 로 바꾸지 않고 UTF-8 로 읽어 그 자리만 � 로 보입니다.
      let euc = null;
      try { euc = decode('euc-kr'); } catch {}
      if (euc != null && !euc.includes('\uFFFD') && /[\uAC00-\uD7A3]/.test(euc)) { text = euc; encoding = 'euc-kr'; } else text = decode('utf-8');
    }
  }
  if (truncated) text = text.replace(/\uFFFD+$/, '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (encoding === 'utf-8') return { text, truncated, binary: false };
  return { text, truncated, binary: false, encoding, ...(encoding === 'euc-kr' ? { note: t('main.previewKind.isntUtf8So') } : {}) };
}
