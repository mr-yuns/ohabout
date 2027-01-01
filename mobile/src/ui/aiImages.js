// Mac 에서 받은 그림의 기억(도구가 만든 그림·내가 보낸 사진, AiParts.jsx 가 씀). 로그아웃하거나 계정이 바뀌면 비워요(MobileApp.jsx).
const imageCache = new Map(); // Mac·참조(imageKey) → Promise<data URL>(같은 그림을 다시 받지 않게, 40개까지)
const fullCache = new Map(); // Mac·참조 → Promise<선명한 data URL>(그림 하나가 1MB 가까이 돼 4개까지만)
// r: 보관한 이미지의 참조(글자), 또는 내가 보낸 사진의 자리({ key·roomId, entryId, i } 를 JSON 으로)
const askImage = (remote, r, full = false) => (r[0] === '{' ? remote.ai[full ? 'sentFull' : 'sent'](JSON.parse(r)) : remote.ai[full ? 'full' : 'image'](r));
const lastMac = new WeakMap(); // 연결 → 마지막 Mac 번호
/** 그림의 열쇠: 어느 Mac 의 어느 그림. 방 번호와 참조가 같아도 Mac 이 다르면 다른 그림이고, Mac 이 잠깐 끊긴 동안은 마지막 Mac 의 것 */
export function imageKey(remote, r) {
  if (remote?.mac?.sid) lastMac.set(remote, remote.mac.sid);
  return `${(remote && lastMac.get(remote)) || ''}|${r}`;
}
export function fullImage(remote, r) {
  const k = imageKey(remote, r);
  if (!fullCache.has(k)) {
    fullCache.set(k, askImage(remote, r, true).catch((e) => { fullCache.delete(k); throw e; }));
    while (fullCache.size > 4) fullCache.delete(fullCache.keys().next().value);
  }
  return fullCache.get(k);
}
export function smallImage(remote, r) {
  const k = imageKey(remote, r);
  if (!imageCache.has(k)) {
    const wait = askImage(remote, r).then((src) => { wait.src = src; return src; }).catch((e) => { imageCache.delete(k); throw e; });
    imageCache.set(k, wait);
    while (imageCache.size > 40) imageCache.delete(imageCache.keys().next().value);
  }
  return imageCache.get(k);
}
const lookCache = new Map(); // Mac·보낸 동영상의 자리 → Promise<{ p, s } | null>(첫 장면, 40개까지)
/** 내가 보낸 동영상의 첫 장면과 길이(Mac 이 읽어 줌). r: 보낸 파일의 자리(JSON) */
export function sentLook(remote, r) {
  const k = imageKey(remote, r);
  if (!lookCache.has(k)) {
    const wait = remote.ai.sentLook(JSON.parse(r)).then((x) => { if (!x && lookCache.get(k) === wait) lookCache.delete(k); return x; }, (e) => { if (lookCache.get(k) === wait) lookCache.delete(k); throw e; }); // 읽지 못한 것은 다음에 다시
    lookCache.set(k, wait);
    while (lookCache.size > 40) lookCache.delete(lookCache.keys().next().value);
  }
  return lookCache.get(k);
}
let film = null; // 받는 중인 보낸 동영상 하나 { k, ctrl, wait, fns, part }
/**
 * 내가 보낸 동영상의 내용(Mac 에서 조각으로 받음). 한 번에 하나만 받아요: 같은 것이면 그 받기를 함께 쓰고, 다른 것을 누르면 앞의 것을 멈춰요
 * (둘이 함께 받으면 사용자당 전송 한도를 넘어 진행·결과까지 막혀요). progress(0~1). → { wait: Promise<Blob>, leave(): 그만 봄, 보는 곳이 없으면 멈춤 }
 */
export function sentVideo(remote, r, progress = null) {
  const k = imageKey(remote, r);
  if (film?.k !== k) {
    film?.ctrl.abort();
    const ctrl = new AbortController();
    const row = { k, ctrl, fns: new Set(), part: 0 };
    row.wait = remote.ai.sentVideo(JSON.parse(r), (got, all) => { row.part = all ? got / all : 1; row.fns.forEach((fn) => fn(row.part)); }, ctrl.signal)
      .finally(() => { if (film === row) film = null; });
    film = row;
  }
  const row = film;
  if (progress) { row.fns.add(progress); progress(row.part); }
  return { wait: row.wait, leave: () => { row.fns.delete(progress); if (!row.fns.size && film === row) { row.ctrl.abort(); film = null; } } };
}
/** 이미 받은 작은 그림(없으면 '') */
export const smallImageNow = (remote, r) => imageCache.get(imageKey(remote, r))?.src || '';
export function forgetAiImages() { imageCache.clear(); fullCache.clear(); lookCache.clear(); film?.ctrl.abort(); film = null; }
