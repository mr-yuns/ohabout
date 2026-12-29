// 서버 범위: 이 Mac 의 자료(대화 사본·찾기 색인·구성원 확인·내 AI 기록·홈 세션·AI 파일 등)를 나누는 기준입니다.
//   · 방 서버가 /api/health 에 고유 번호(serverId)를 주면 그 번호로 나눕니다("ohabout-server:<번호>"). 서버 주소가 바뀌어도(DB 를 새 서버로 옮김)
//     같은 자료를 씁니다. 번호를 주지 않는 서버는 서버 주소로 나눕니다.
//   · 설정(config.json)의 serverIds 에 "주소 → 번호" 짝을 기억해, 서버에 닿지 못해도 같은 범위를 엽니다.
//   · 각 저장소는 이 기준 글자를 받아 각자의 방식으로 해시해 폴더 이름을 정합니다.
// 옛 범위의 자료를 새 범위로 옮기는 일은 하지 않습니다(서버를 새로 시작하면 자료도 새로 쌓음).
// Electron 을 쓰지 않는 순수 모듈입니다(시험: test/serverScope.test.mjs).
const ID = /^[A-Za-z0-9_-]{16,64}$/;
const ID_PREFIX = 'ohabout-server:';
export const validServerId = (id) => typeof id === 'string' && ID.test(id);
/** 서버 고유 번호로 정한 범위 기준 글자(번호가 맞지 않으면 ''). */
export const idBase = (serverId) => (validServerId(serverId) ? ID_PREFIX + serverId : '');
export const isIdBase = (base) => String(base || '').startsWith(ID_PREFIX);

/** 주소에 맞는 범위 기준: 번호를 받았으면 그 번호, 아니면 기억해 둔 번호, 둘 다 없으면 주소 그대로. */
export function scopeBaseFor(config, url, serverId = null) {
  if (validServerId(serverId)) return idBase(serverId);
  const known = config.get('serverIds')?.[url];
  return validServerId(known) ? idBase(known) : url;
}
/** "주소 → 번호" 짝을 기억합니다(번호가 바뀌었으면 새 번호로). 번호를 주지 않는 서버면 지웁니다. */
export function rememberServerId(config, url, serverId) {
  const all = { ...(config.get('serverIds') || {}) };
  if (validServerId(serverId)) {
    if (all[url] === serverId) return;
    all[url] = serverId;
  } else {
    if (!Object.hasOwn(all, url)) return;
    delete all[url];
  }
  config.set('serverIds', all);
}
