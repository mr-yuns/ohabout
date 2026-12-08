// 사용자 프로필(아바타 색, 사진, 상태 메시지)을 화면 전체에서 사용자 번호로 찾습니다.
// 서버는 사람 정보에 사진의 판 번호(photoV)만 싣고, 사진 자체는 처음 보일 때 한 번 받아 둡니다.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

const profiles = new Map(); // 사용자 번호 -> { tone, photoV, statusText }
const photos = new Map(); // `${번호}:${판}` -> data URL, 또는 받는 중인 Promise
const subs = new Set();
let version = 0;
let generation = 0;
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** 서버가 준 사람 목록(나, 방 구성원, 1:1 상대)을 기억합니다. 렌더 중이 아니라 effect·이벤트에서 부릅니다. */
export function rememberProfiles(list) {
  let changed = false;
  for (const u of list || []) {
    const id = Number(u?.userId ?? u?.id);
    if (!id || u.photoV === undefined) continue; // 프로필이 실리지 않은 옛 서버의 응답은 건너뜁니다.
    const next = { tone: Number.isInteger(u.tone) ? u.tone : null, photoV: u.photoV || 0, statusText: u.statusText || '' };
    const cur = profiles.get(id);
    if (cur && cur.tone === next.tone && cur.photoV === next.photoV && cur.statusText === next.statusText) continue;
    profiles.set(id, next);
    changed = true;
  }
  if (changed) {
    version += 1;
    subs.forEach((fn) => fn());
  }
}

export function useProfile(id) {
  useSyncExternalStore(subscribe, () => version, () => version); // 셋째 인자: 화면 없이 그릴 때(시험의 정적 그리기)도 같은 값
  return profiles.get(Number(id)) || null;
}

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

/** 방금 올린 내 사진은 서버에서 다시 받지 않습니다. */
export const putPhoto = (id, v, src) => photos.set(`${id}:${v}`, src);

/** 계정·서버 전환 때 이전 계정의 프로필과 늦게 도착한 사진 응답을 버립니다. */
export function clearProfiles() {
  generation += 1;
  profiles.clear();
  photos.clear();
  version += 1;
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
