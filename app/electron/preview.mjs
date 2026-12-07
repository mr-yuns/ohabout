// 첨부 미리보기를 만듭니다. 파일 내용은 화면에서 HTML 로 해석되지 않는 모양으로만 넘깁니다.
// - 이미지: 내용으로 종류를 확인한 뒤 data URL
// - 텍스트: 앞부분의 글자(화면은 글자 그대로 보여 줌)
// - PDF: macOS 의 PDFKit 으로 쪽마다 그림(PNG)으로 바꿔서 넘깁니다. 화면은 그림만 보여 주므로 문서 안의 스크립트·링크가 실행되지 않습니다.
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { previewKind, sniffImage, isPdf, textPreview, PDF_PREVIEW_PAGES, TEXT_PREVIEW_MAX } from './previewKind.mjs';
import { t as tr } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

// osascript(자바스크립트) 로 PDFKit 을 불러 쪽을 PNG 로 저장합니다. 경로는 인자로만 넘깁니다(스크립트 글에 끼워 넣지 않음).
const PDF_SCRIPT = `
ObjC.import('Quartz');
ObjC.import('AppKit');
function run(argv) {
  var doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (doc.isNil()) return JSON.stringify({ error: 'open' });
  if (doc.isLocked) return JSON.stringify({ error: 'locked' });
  var total = Number(doc.pageCount);
  var n = Math.min(total, Number(argv[2]));
  var width = Number(argv[3]);
  for (var i = 0; i < n; i++) {
    var page = doc.pageAtIndex(i);
    var b = page.boundsForBox($.kPDFDisplayBoxCropBox);
    var h = Math.max(1, Math.round(b.size.height * width / Math.max(1, b.size.width)));
    var img = page.thumbnailOfSizeForBox($.NSMakeSize(width, Math.min(h, width * 4)), $.kPDFDisplayBoxCropBox);
    var rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);
    var png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
    // 임시 파일을 거치지 않고 바로 씁니다(샌드박스가 쓰기를 이 폴더 하나로 한정하므로).
    png.writeToFileAtomically(argv[1] + '/' + ('00' + (i + 1)).slice(-3) + '.png', false);
  }
  return JSON.stringify({ total: total, pages: n });
}`;

function run(cmd, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}

// PDF 를 읽는 프로세스(osascript 안의 PDFKit)는 macOS 샌드박스 안에서 돌립니다.
// 방에서 받은 PDF 에 PDFKit 의 결함을 노린 내용이 있어도, 네트워크를 쓰거나 임시 폴더 밖에 파일을 쓰거나
// 홈 폴더의 자료(문서·키·앱 설정)를 읽지 못합니다. 쓰기는 이 변환에 쓰는 임시 폴더 하나로 한정합니다.
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
export const PDF_SANDBOX = [
  '(version 1)',
  '(allow default)',
  '(deny network*)',
  '(deny file-write*)',
  '(allow file-write* (subpath (param "WORK")) (literal "/dev/null") (literal "/dev/dtracehelper"))',
  '(deny file-read* (subpath (param "HOME")))',
  '(allow file-read* (subpath (param "WORK")))',
  '(allow file-read-metadata (subpath (param "HOME")))',
].join('');

async function runPdfScript(args) {
  const base = ['-l', 'JavaScript', '-e', PDF_SCRIPT, ...args];
  if (!existsSync(SANDBOX_EXEC)) return run('/usr/bin/osascript', base, 20000);
  return run(SANDBOX_EXEC, ['-p', PDF_SANDBOX, '-D', `WORK=${args[1]}`, '-D', `HOME=${homedir()}`, '/usr/bin/osascript', ...base], 20000);
}

/**
 * PDF 의 앞쪽 몇 쪽을 그림으로 바꿉니다.
 * @param {Buffer} bytes
 * @param {string} tmpRoot 앱 전용 임시 폴더(0700). 끝나면 만든 것을 지웁니다.
 * @returns {Promise<{ pages: string[], total: number }>} pages 는 PNG data URL
 */
export async function renderPdf(bytes, tmpRoot, { maxPages = PDF_PREVIEW_PAGES, width = 1400 } = {}) {
  mkdirSync(tmpRoot, { recursive: true, mode: 0o700 });
  chmodSync(tmpRoot, 0o700);
  // 실제 경로로 씁니다(샌드박스는 심볼릭 링크를 따라간 경로로 판단합니다. /var → /private/var).
  const dir = realpathSync(mkdtempSync(join(tmpRoot, 'pdf-')));
  try {
    const src = join(dir, 'in.pdf');
    writeFileSync(src, bytes, { mode: 0o600 });
    const out = JSON.parse(await runPdfScript([src, dir, String(maxPages), String(width)]));
    if (out.error === 'locked') throw localError(tr('main.preview.pdfPasswordProtectedSo'));
    if (out.error) throw localError(tr('main.preview.couldntOpenPdf'));
    const pages = readdirSync(dir).filter((f) => /^\d{3}\.png$/.test(f)).sort().map((f) => `data:image/png;base64,${readFileSync(join(dir, f)).toString('base64')}`);
    if (!pages.length) throw localError(tr('main.preview.couldntConvertPdfImage'));
    return { pages, total: Number(out.total) || pages.length };
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * 화면에 넘길 미리보기를 만듭니다.
 * @returns {Promise<{ kind: 'image'|'pdf'|'text'|'none', size: number, src?: string, pages?: string[], total?: number, text?: string, truncated?: boolean, note?: string }>}
 */
export async function buildPreview({ name, mime, bytes }, tmpRoot) {
  const size = bytes.length;
  const kind = previewKind({ name, mime });
  if (kind === 'image') {
    const real = sniffImage(bytes);
    if (!real) return { kind: 'none', size, note: tr('main.preview.fileCantReadImage') };
    return { kind: 'image', size, src: `data:${real};base64,${bytes.toString('base64')}` };
  }
  if (kind === 'pdf') {
    if (!isPdf(bytes)) return { kind: 'none', size, note: tr('main.preview.fileCantReadPdf') };
    try {
      const { pages, total } = await renderPdf(bytes, tmpRoot);
      return { kind: 'pdf', size, pages, total, truncated: total > pages.length, note: total > pages.length ? tr('main.preview.showingOnlyFirstPages', { total, length: pages.length }) : '' };
    } catch (e) {
      return { kind: 'none', size, note: e?.message && /PDF/.test(e.message) ? e.message : tr('main.preview.pdfCantPreviewedDownload') };
    }
  }
  if (kind === 'text') {
    const t = textPreview(bytes);
    if (t.binary) return { kind: 'none', size, note: tr('main.preview.hasNonTextContent') };
    // note: 앞부분만 보이는지와 UTF-8 이 아닌 인코딩으로 읽었는지(EUC-KR)를 함께 알립니다.
    const note = [t.truncated ? tr('main.preview.showingOnlyFirstPart', { round: Math.round(TEXT_PREVIEW_MAX / 1024) }) : '', t.note || ''].filter(Boolean).join(' ');
    return { kind: 'text', size, text: t.text, truncated: t.truncated, note };
  }
  return { kind: 'none', size, note: '' };
}
