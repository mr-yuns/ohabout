// 사용자 프로필(아바타 색, 사진, 상태 메시지)을 화면 전체에서 사용자 번호로 찾습니다.
// 서버는 사람 정보에 사진의 판 번호(photoV)만 싣고, 사진 자체는 처음 보일 때 한 번 받아 둡니다.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

// 사용자 번호 -> { tone, photoV, statusText(받은 적이 없으면 undefined), faceV: 얼굴 번호(모르면 null), top: 지금까지 본 가장 큰 사진 번호, removed: 지웠다는 소식을 직접 들었는지,
// alias: 회사 밖이나 비공개일 때 보이는 임시 이름(없으면 '') }. 얼굴은 사람마다 하나만 기억해서, 이 이름이 적힌 자리에서는 사진을 그리지 않아요(faceHidden).
const profiles = new Map();
const photos = new Map(); // `${번호}:${판}` -> data URL, 또는 받는 중인 Promise
const gone = new Set(); // 계정을 지운 사람: 방 목록·게임에 남은 옛 정보가 다시 와도 얼굴이 되살아나지 않게
const subs = new Set();
let generation = 0;
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

// 이미 적은 줄의 표시. 줄을 { ...m } 으로 베껴도 따라가서(기억해 둔 방의 구성원 줄은 AI 상태가 바뀔 때마다 새 객체가 돼요), 옛 줄이 새 얼굴을 덮지 않아요.
// 적은 때의 값도 함께 둬요: 베끼며 얼굴을 새 값으로 바꾼 줄({ ...user, ...답 })은 새 줄이에요.
const READ = Symbol('read');
const stamp = (u) => `${generation}|${u.photoV}|${u.tone}|${u.statusText}`;

/** 번호가 없는 옛 서버(1.0.97)의 줄이 지난 것인지. 사진 번호는 오르기만 하지만 사진이 없으면 0 이라 "아직 없음"과 "지움"을 다 가르지는 못해요. */
function passed(u, cur, live) {
  const mark = stamp(u);
  if (u[READ] === mark) return true;
  if (Object.isExtensible(u)) u[READ] = mark;
  if (!cur || !u.photoV) return false;
  // 지운 사진과 번호가 같으면 지우기 전에 보낸 답이에요. 지웠다는 소식 없이 0 이 된 것은 늦게 온 옛 목록 탓일 수 있어, 다시 온 번호를 믿어요(글자로 굳지 않게).
  return u.photoV < cur.top || (u.photoV === cur.top && !cur.photoV && cur.removed && !live);
}

/**
 * 서버가 준 사람 목록(나, 방 구성원, 1:1 상대)을 기억합니다. 렌더 중이 아니라 effect·이벤트·답을 받은 자리에서 부릅니다.
 * 얼굴(사진·색·상태 메시지)이 바뀔 때마다 오르는 번호(faceV)가 큰 쪽이 새 얼굴이라, 기억해 둔 옛 줄이나 늦게 온 답은 건너뛰어요.
 * live: 바뀌자마자 온 소식(member.changed)인지. 온 차례가 곧 바뀐 차례예요(옛 서버에서만 봐요).
 */
export function rememberProfiles(list, live = false) {
  let changed = false;
  for (const u of list || []) {
    const id = Number(u?.userId ?? u?.id);
    if (!id || u.photoV === undefined || gone.has(id)) continue; // 프로필이 실리지 않은 옛 서버의 응답도 건너뜁니다.
    const cur = profiles.get(id);
    const numbered = Number.isSafeInteger(u.faceV);
    if (numbered ? u.faceV < cur?.faceV : passed(u, cur, live)) continue;
    // masked: 임시 이름으로 보이는 자리의 줄이라 사진이 가려졌어요. 같은 얼굴의 사진을 회사 자리에서 이미 알면 지우지 않아요.
    const photoV = u.masked && numbered && cur?.faceV === u.faceV ? cur.photoV : u.photoV || 0;
    const alias = (u.masked ? u.name : u.outName) || '';
    const next = {
      tone: Number.isInteger(u.tone) ? u.tone : null, photoV, statusText: u.statusText ?? cur?.statusText, // 상태 메시지를 싣지 않는 목록(멘션 명단)은 알던 값을 지우지 않아요
      faceV: numbered ? u.faceV : cur?.faceV ?? null, top: Math.max(cur?.top || 0, photoV), removed: !photoV && (live || !!(cur?.removed && !cur.photoV)), alias,
    };
    if (cur && cur.tone === next.tone && cur.photoV === photoV && cur.alias === alias && cur.statusText === next.statusText) { Object.assign(cur, next); continue; } // 보이는 것이 그대로면 다시 그리지 않아요
    profiles.set(id, next);
    changed = true;
  }
  if (changed) subs.forEach((fn) => fn());
}

/**
 * 사람 목록을 실은 서버의 답(구성원·사람 찾기·접속자·관리)을 받는 자리에서: 그 사람들을 기억하고 답은 그대로 돌려줘요.
 * 서비스 봇 답(bots)은 번호가 사람 번호와 겹쳐서 넣지 않아요. 새로 받는 자리가 빠지지 않게 app/test/peopleFaces.test.mjs 가 봐요.
 */
export function keepPeople(answer) {
  rememberProfiles([answer?.users, answer?.members, answer?.late].filter(Array.isArray).flat()); // 접속자 답의 members 는 참거짓이에요
  return answer;
}

/** 계정을 지운 사람(account.cache.removed): 사진·색·상태 메시지를 비워, 이미 그려 둔 글·투표의 얼굴도 이름 글자로 돌아가고 다시 채워지지 않아요. */
export function forgetProfiles(ids) {
  for (const id of ids || []) { gone.add(Number(id)); profiles.set(Number(id), { tone: null, photoV: 0, statusText: '', faceV: Infinity }); }
  subs.forEach((fn) => fn());
}

/**
 * 다시 이어졌어요: 이제 받는 목록이 끊기기 전의 소식보다 새것이라, "지웠다"는 표시를 풀고 목록의 사진을 믿어요.
 * 옛 서버의 소식은 색만 바꿔도 사진 0 이 실려 지운 것과 같아 보여요. 풀지 않으면 끊긴 사이에 놓친 첫 사진이 계속 글자예요.
 */
export function profilesReconnected() { for (const p of profiles.values()) p.removed = false; }

/** 그 사람의 기억한 값(없으면 null, 화면 밖에서 한 번 읽을 때) */
export const profileNow = (id) => profiles.get(Number(id)) || null;

/** 그 사람의 기억한 값(없으면 null). 그 사람이 바뀔 때만 다시 그려요. */
export function useProfile(id) {
  const read = () => profiles.get(Number(id)) || null;
  return useSyncExternalStore(subscribe, read, read); // 셋째 인자: 화면 없이 그릴 때(시험의 정적 그리기)도 같은 값
}

/**
 * 보일 상태 메시지. told: 그 화면이 받은 줄의 값. 얼굴 번호를 싣는 서버면 기억한 값이 늘 가장 새것이고,
 * 옛 서버면 끊긴 사이의 변경을 놓쳤을 수 있어 방금 받은 줄이 먼저예요.
 */
export const statusOf = (profile, told) => (profile?.faceV != null ? profile.statusText ?? told : told ?? profile?.statusText) ?? '';

/** 같은 사진의 요청을 합칩니다. 계정이 바뀌면 이전 요청의 결과도 폐기합니다. */
export async function fetchProfilePhoto(id, v) {
  if (!v) return '';
  const key = `${id}:${v}`;
  if (photos.has(key)) return photos.get(key);
  const request = window.room.api('GET', `/api/users/${id}/photo`).then(r => {
    if (photos.get(key) !== request) return '';
    const photo = r?.photo || '';
    photos.set(key, photo);
    return photo;
  }).catch(() => {
    if (photos.get(key) === request) photos.delete(key);
    return '';
  });
  photos.set(key, request);
  return request;
}

export function usePhoto(id, v) {
  const scope = useSyncExternalStore(subscribe, () => generation, () => generation);
  const key = `${id}:${v}`;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!v || typeof photos.get(key) === 'string') return;
    let alive = true;
    fetchProfilePhoto(id, v).then(src => {
      if (alive && scope === generation) setLoaded({ scope, key, src });
    });
    return () => { alive = false; };
  }, [scope, key, id, v]);
  const cached = v ? photos.get(key) : '';
  if (typeof cached === 'string') return cached;
  return loaded?.scope === scope && loaded.key === key ? loaded.src : '';
}

/** 이 이름이 적힌 자리에서 사진을 숨겨야 하는지: 그 사람의 임시 이름이면 회사 밖이거나 비공개예요. profile 은 useProfile 의 값 */
export const faceHidden = (profile, name) => !!profile?.alias && name === profile.alias;

/** 그 사람의 받아 둔 사진(없거나 아직 받는 중이거나, 그 이름의 자리에서 숨기는 얼굴이면 ''). */
export const photoNow = (id, name) => { if (faceHidden(profiles.get(Number(id)), name)) return ''; const src = photos.get(`${id}:${profiles.get(Number(id))?.photoV}`); return typeof src === 'string' ? src : ''; };

/** 방금 올린 내 사진은 서버에서 다시 받지 않습니다. */
export const putPhoto = (id, v, src) => photos.set(`${id}:${v}`, src);

/** 계정·서버 전환 때 이전 계정의 프로필과 늦게 도착한 사진 응답을 버립니다. */
export function clearProfiles() {
  generation += 1;
  profiles.clear();
  photos.clear();
  gone.clear();
  subs.forEach((fn) => fn());
}

// 가로×세로 화소 수 상한. 파일은 작아도 화소가 아주 많은 사진은 자르기·줄이기에서 메모리를 크게 써서 막습니다.
export const PHOTO_PIXELS_MAX = 50_000_000;
/** 고른 사진 파일을 확인하고 그림으로 엽니다(자르기 창에 넘깁니다). */
export async function loadPhoto(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file?.type || '')) throw new Error(tNow('misc.profile.type'));
  if (file.size > 10 * 1024 * 1024) throw new Error(tNow('misc.profile.big'));
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error(tNow('misc.profile.read'))); r.readAsDataURL(file); });
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(tNow('misc.profile.open'))); i.src = url; });
  if (img.naturalWidth * img.naturalHeight > PHOTO_PIXELS_MAX) throw new Error(tNow('misc.profile.pixels'));
  return img;
}

// 자르기 창: 정사각형 틀(CROP_VIEW px) 위에서 사진을 끌고 키웁니다. 위치 x, y 는 틀 왼쪽 위에서 사진 왼쪽 위까지(화면 px), s 는 화면 배율입니다.
export const CROP_VIEW = 240;
/** 사진이 틀을 늘 덮도록 위치를 맞춥니다. zoom 1 이면 짧은 변이 틀에 꼭 맞습니다. */
export function clampCrop({ w, h }, zoom, x, y, view = CROP_VIEW) {
  const s = (view / Math.min(w, h)) * zoom;
  return { s, x: Math.min(0, Math.max(view - w * s, x)), y: Math.min(0, Math.max(view - h * s, y)) };
}
/**
 * 손가락(하나면 옮기기, 둘이면 벌려 키우기)으로 맞춘 자리. from: 손가락이 닿은 때 { zoom, x, y, at: [[x, y], …] }, to: 지금 손가락 자리(같은 차례, 틀 왼쪽 위 기준).
 * 두 손가락 가운데 있던 부분이 손가락을 따라가요(iPhone 사진 앱과 같음).
 */
export function fingerCrop(dims, from, to, { max = 4, view = CROP_VIEW } = {}) {
  const two = from.at.length > 1 && to.length > 1;
  const mid = (p) => (two ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : p[0]);
  const gap = (p) => Math.max(1, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]));
  const zoom = two ? Math.min(max, Math.max(1, from.zoom * gap(to) / gap(from.at))) : from.zoom;
  const k = zoom / from.zoom, a = mid(from.at), b = mid(to);
  return { zoom, ...clampCrop(dims, zoom, b[0] - (a[0] - from.x) * k, b[1] - (a[1] - from.y) * k, view) };
}
/** 틀에 보이는 부분을 원본 사진의 정사각형 영역으로 바꿉니다. */
export const cropArea = ({ s, x, y }, view = CROP_VIEW) => ({ sx: Math.abs(x) / s, sy: Math.abs(y) / s, side: view / s }); // x, y 는 늘 0 이하

/** 사진의 정사각형 영역을 작게 줄입니다(서버에는 이 작은 사진만 올립니다). */
// JPEG 는 투명한 곳을 담지 못해 그대로 두면 검게 바뀝니다. 바탕을 흰색으로 먼저 채웁니다.
// JPEG 를 그대로 쓰는 까닭: 96×96 이면 서버 상한(PHOTO_MAX 6만 자) 안에 늘 들어오고, 서버가 받는 형식(PNG·JPEG·WebP)에도 맞습니다.
export function cropPhoto(img, { sx, sy, side }, size = 96) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.85);
}
