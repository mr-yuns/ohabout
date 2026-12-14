import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { features } from './ohabout-site/content.mjs';
import { homeScenes } from './ohabout-site/home-content.mjs';
import { clipIds, mediaName } from './ohabout-site/scenes.mjs';

export const ohaboutPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const files = new Map([
  ['media/alpine.webp', 'image/webp'], ['media/social.jpg', 'image/jpeg'],
  ['tokens.css', 'text/css; charset=utf-8'], ['site.css', 'text/css; charset=utf-8'], ['docs.css', 'text/css; charset=utf-8'],
  ['site.js', 'text/javascript; charset=utf-8'], ['docs-search.js', 'text/javascript; charset=utf-8'],
  ['favicon.svg', 'image/svg+xml'], ['apple-touch-icon.png', 'image/png'], ['mail-logo.png', 'image/png'],
  ['mark.svg', 'image/svg+xml'], ['lockup.svg', 'image/svg+xml'], ['site-lockup.svg', 'image/svg+xml'],
]);

// 앱 그림은 밝게 한 장, 어둡게 한 장(<id>.webp, <id>-dark.webp)이에요.
const pictures = new Set([...clipIds, 'orbit-phone-home', 'overview', 'mac-hero', 'phone-home', 'phone-chats', ...Object.keys(features).filter(id => id !== 'overview')]);
for (const { scenes } of homeScenes) for (const { id } of scenes) pictures.add(id);
for (const picture of pictures) for (const lang of ['ko', 'en']) {
  const id = mediaName(picture, lang);
  files.set(`media/${id}.webp`, 'image/webp');
  files.set(`media/${id}-dark.webp`, 'image/webp');
}
// 앱 미리보기 짧은 영상(소리 없음): <id>.mp4, <id>-dark.mp4
for (const clip of clipIds) for (const lang of ['ko', 'en']) {
  const id = mediaName(clip, lang);
  files.set(`media/${id}.mp4`, 'video/mp4');
  files.set(`media/${id}-dark.mp4`, 'video/mp4');
}

// 영상 탐색(특히 Safari)은 Range 요청이 있어야 해요. 한 구간(bytes=a-b, a-, -n)만 받고, 그 밖의 형식은 전체 파일로 답해요.
// 돌려주는 값: null(Range 없음·지원 안 하는 형식), { start, end }, 또는 { invalid: true }(범위가 파일 밖이라 416)
function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value || '');
  if (!match || (!match[1] && !match[2])) return null;
  let start, end;
  if (match[1]) {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  } else {
    const last = Number(match[2]);
    if (last === 0) return { invalid: true };
    start = Math.max(0, size - last);
    end = size - 1;
  }
  return start >= size || start > end ? { invalid: true } : { start, end };
}

export async function serveOhaboutAsset(req, res, name) {
  const type = files.get(name);
  if (!type) {
    res.writeHead(404);
    return res.end();
  }
  const file = new URL(`./ohabout-site/${name}`, import.meta.url);
  const { size, mtimeMs } = await stat(file);
  // 매번 다시 확인하되(must-revalidate), 바뀌지 않았으면 304 로 끝나게 ETag·Last-Modified 를 붙여요(그림·스크립트를 방문마다 통째로 다시 받지 않게).
  const etag = `W/"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`;
  const modified = new Date(Math.floor(mtimeMs / 1000) * 1000);
  const cache = { 'Cache-Control': 'public, max-age=0, must-revalidate', ETag: etag, 'Last-Modified': modified.toUTCString() };
  const video = type === 'video/mp4';
  if (video) cache['Accept-Ranges'] = 'bytes';
  const since = Date.parse(req.headers['if-modified-since'] || '');
  const match = req.headers['if-none-match'];
  if (match ? match.split(',').some(t => t.trim() === etag || t.trim() === '*') : (Number.isFinite(since) && since >= modified.getTime())) {
    res.writeHead(304, cache);
    return res.end();
  }
  // If-Range 가 맞지 않으면 Range 를 무시하고 전체 파일로 답해요.
  const ifRange = req.headers['if-range'];
  const rangeOk = !ifRange || ifRange === etag || Date.parse(ifRange) === modified.getTime();
  const range = video && req.method === 'GET' && rangeOk ? byteRange(req.headers.range, size) : null;
  if (range?.invalid) {
    res.writeHead(416, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...cache, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
    return res.end();
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...cache,
    ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': range.end - range.start + 1 } : { 'Content-Length': size }),
  });
  if (req.method === 'HEAD' || res.destroyed) return res.end();
  const stream = createReadStream(file, range || undefined);
  res.once('close', () => stream.destroy());
  stream.once('error', (error) => res.destroy(error));
  stream.pipe(res);
}
