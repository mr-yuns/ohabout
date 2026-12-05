import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homeScenes } from './ohabout-site/home-content.mjs';

export const ohaboutPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const files = new Map([
  ['site.css', 'text/css; charset=utf-8'], ['site.js', 'text/javascript; charset=utf-8'],
  ['docs-search.js', 'text/javascript; charset=utf-8'],
  ['docs.css', 'text/css; charset=utf-8'], ['footer.css', 'text/css; charset=utf-8'],
  ['mark.svg', 'image/svg+xml'], ['lockup.svg', 'image/svg+xml'], ['site-lockup.svg', 'image/svg+xml'],
  ['media/overview.webp', 'image/webp'],
]);
for (const clip of ['channel', 'workspace', 'share']) {
  files.set(`media/${clip}.mp4`, 'video/mp4');
  files.set(`media/${clip}.webp`, 'image/webp');
  for (const lang of ['ko', 'en']) files.set(`media/${clip}.${lang}.vtt`, 'text/vtt; charset=utf-8');
}

for (const { scenes } of homeScenes) {
  for (const { id } of scenes) {
    files.set(`media/${id}.mp4`, 'video/mp4');
    files.set(`media/${id}.webp`, 'image/webp');
  }
}

// 동영상 탐색에는 단일 byte range면 충분합니다. 미지원 단위나 다중 범위는 전체 파일로 응답합니다.
function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value || '');
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return { start, end };
}

export async function serveOhaboutAsset(req, res, name) {
  const type = files.get(name);
  if (!type) {
    res.writeHead(404);
    return res.end();
  }
  const file = new URL(`./ohabout-site/${name}`, import.meta.url);
  const { size } = await stat(file);
  const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=0, must-revalidate' };
  let range = null;
  if (type === 'video/mp4') {
    headers['Accept-Ranges'] = 'bytes';
    if (req.method === 'GET' && !req.headers['if-range']) range = byteRange(req.headers.range, size);
  }
  if (range) {
    if (range.start > range.end) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
      return res.end();
    }
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
  }
  headers['Content-Length'] = range ? range.end - range.start + 1 : size;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD' || res.destroyed) return res.end();
  const stream = createReadStream(file, range || undefined);
  res.once('close', () => stream.destroy());
  stream.once('error', (error) => res.destroy(error));
  stream.pipe(res);
}
