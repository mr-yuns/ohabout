// 대화에 붙은 사진을 잠시 들고 있는 곳: 방을 다시 열거나 방금 보낸 사진을, 다시 받지 않고 첫 장면부터 그려요(2026-12-22 QA MO-08·10).
// 풀어 둔 사진은 메모리에만 두고 파일로 쓰지 않아요. 개수와 크기에 상한을 두고 오래 보지 않은 것부터 버리며, 로그아웃하면 모두 버려요(parts.jsx clearPhotos).
export const PICTURES_MAX = 40;
export const PICTURE_BYTES_MAX = 32 * 1024 * 1024;

const held = new Map(); // 첨부 번호 → { id, blob, url, uses, sending }(뒤로 갈수록 최근에 본 것)
let bytes = 0; // 보내는 중인 것(sending)은 세지 않음
let sending = 0;

function drop(entry) {
  sendingPicture(entry.id, false);
  held.delete(entry.id);
  bytes -= entry.blob.size;
  URL.revokeObjectURL(entry.url);
}
// 화면에 그려진 것(uses)은 남기고 오래된 것부터 버려요. fresh: 방금 넣어 아직 그려지지 않은 것(그려진 것만으로 한도가 차 있어도 남김, 다음 정리 때 버림)
function trim(fresh) {
  for (const entry of [...held.values()]) {
    if (held.size - sending <= PICTURES_MAX && bytes <= PICTURE_BYTES_MAX) return;
    if (!entry.uses && !entry.sending && entry !== fresh) drop(entry);
  }
}

/** 사진 하나를 들고 있어요. 이미 있으면 그것을 돌려줘요. 화면에 그릴 것은 받은 자리에서 바로 holdPicture 로 붙들어요(다음 사진이 오면 버려질 수 있음). → { id, blob, url } */
export function keepPicture(id, blob, { sending: out = false } = {}) {
  const key = String(id);
  let entry = held.get(key);
  if (entry) { if (out) sendingPicture(key, true); return entry; }
  entry = { id: key, blob, url: URL.createObjectURL(blob), uses: 0, sending: false };
  held.set(key, entry);
  bytes += blob.size;
  if (out) sendingPicture(key, true);
  trim(entry);
  return entry;
}

/**
 * 보내는 동안(on)은 상한에 세지 않고 버리지도 않아요. 그 사진은 보낼 줄이 이미 들고 있어 메모리가 더 들지 않고,
 * 세면 큰 사진 여러 장을 보낼 때 앞의 그림이 비거나 대화의 다른 사진이 밀려나요. 줄이 사라지면(!on) 다시 세요.
 */
export function sendingPicture(id, on) {
  const entry = held.get(String(id));
  if (!entry || entry.sending === on) return;
  entry.sending = on;
  sending += on ? 1 : -1;
  bytes += on ? -entry.blob.size : entry.blob.size;
  if (!on) queueMicrotask(() => trim()); // 진짜 글이 같은 그림을 이어 붙든 뒤에
}

/** 들고 있는 사진(없으면 null). gone: 지워진 첨부면 버리고 null. */
export function pictureOf(id, gone = false) {
  const entry = held.get(String(id));
  if (!entry) return null;
  if (gone) { entry.gone = true; if (!entry.uses) drop(entry); return null; }
  held.delete(entry.id);
  held.set(entry.id, entry);
  return entry;
}

/** 보내는 동안 쓰던 임시 번호를 서버가 준 번호로 바꿔요. 같은 그림·같은 주소라 화면은 그대로예요. */
export function renamePicture(from, to) {
  const entry = held.get(String(from));
  if (!entry || held.has(String(to))) return;
  held.delete(entry.id);
  entry.id = String(to);
  held.set(entry.id, entry);
}

/** 그리는 동안 버리지 않게 잡아요. 돌려주는 함수를 부르면 놓아요. */
export function holdPicture(entry) {
  entry.uses += 1;
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    entry.uses -= 1;
    if (held.get(entry.id) !== entry) { if (!entry.uses) URL.revokeObjectURL(entry.url); }
    else if (entry.gone && !entry.uses) drop(entry);
    else queueMicrotask(() => trim()); // 보내는 중 줄이 진짜 글로 바뀌는 때처럼, 한 장면에서 놓은 사진을 다음 줄이 이어 붙들 수 있게
  };
}

/** 모두 버려요(로그아웃). 아직 그려진 것의 주소는 그 줄이 사라질 때 지워요. */
export function clearPictures() {
  for (const entry of held.values()) if (!entry.uses) URL.revokeObjectURL(entry.url);
  held.clear();
  bytes = 0;
  sending = 0;
}
export const pictureStats = () => ({ count: held.size, bytes });
