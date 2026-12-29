// 새 작업을 만들고 첫 요청을 보내요(에이전트 탭의 새 작업 시트 HomeAi.jsx, AI에게 묻기의 [작업으로 맡기기] Ask.jsx).
// 만드는 것과 보내는 것이 따로라 그 사이 어디서 끊겨도 글이 한 곳에는 남아요:
//   만들지 못했거나 보내기 전에 멈춤 → 시트에 그대로(던짐). 다시 누르면 만들어 둔 작업에 같은 번호로 보내요
//   보냈는데 거절됐거나 답만 받지 못함 → 그 작업의 줄(↻ | ✕). 다른 Mac 을 보게 됐어도 보낸 Mac 의 작업에 남고, 폰의 작업 목록에 보여요(aiDraft.js unsentTasks)
import { t as tNow } from '@core/i18n/index.mjs';
import { aiDraft, otherMac } from './aiDraft.js';
import { answerLost } from './aiState.js';

/**
 * sid: 맡길 Mac · from: 글이 있는 시트의 AiDraft · settings: 고른 것(바뀌면 새 작업) · ai·cwd: 목록에 보일 것 · create(): 작업을 만들고 번호를 돌려줌
 * c: { body, typed, list, img } · files(key): 첫 요청에 붙일 것 · why(e): 줄에 보일 까닭
 * → { key, own: 그 작업의 AiDraft, sent: Mac 이 받았는지, here: 지금도 그 Mac 을 보고 있는지 }
 */
export async function startTask({ room, remote, sid, from, settings = '', ai, cwd = '', create, c, files = () => undefined, why }) {
  const { epoch } = room;
  const userId = room.user?.id;
  const left = () => room.epoch !== epoch; // 로그아웃했거나 다른 계정이 됨
  const ready = () => {
    if (left() || otherMac(remote, sid)) throw new Error(tNow('mobile.aiHome.macChanged'));
    if (!remote.mac) throw Object.assign(new Error(tNow('mobile.bridge.macOffline')), { code: 'offline' });
  };
  ready();
  const started = from.startedTask(sid, settings, c.body) || { sid, settings, key: await create() };
  if (!left()) from.task = started;
  ready();
  const { key } = started;
  const own = aiDraft(room, userId, `solo:${key}`);
  const sent = await own.firstAsk({ ...c, mac: sid }, (askId) => remote.solo.send(key, c.body, { ...files(key), askId }), {
    from, first: { ai, cwd, mac: sid }, why, stay: (e) => left() || (otherMac(remote, sid) && !answerLost(e)),
  });
  from.task = null;
  return { key, own, sent, here: !left() && !otherMac(remote, sid) };
}
