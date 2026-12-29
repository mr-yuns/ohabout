// 폰 채널의 내 AI 의 여러 파일·묻기를 Mac 에서 실행하는 부분(main.mjs 가 RemoteAi 의 deps 로 씀, 2026-12-20).
// 파일은 Mac 채널 입력창의 내 AI 첨부(aiFile:add → ai:chat)와 같은 방별 보관소(AiFiles)에 두고, room.ask 때 같은 commit 으로 그 요청의 폴더로 옮겨요.
// 폰이 올린 파일은 phone 으로 표시해 Mac 화면의 붙여 두기 상한(AI_STAGED_MAX)에 세지 않아요(폰 몫은 remoteAi 의 PHONE_FILES_COUNT 가 따로 셈).
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

/**
 * @param {object} o
 * @param {import('./aiFiles.mjs').AiFiles} o.files 방별 첨부 보관소(main 의 aiFiles)
 * @param {(roomId: number) => void} o.ready 폰이 이 방에 묻거나 파일을 올려도 되는지(작업 공간 없음·플랫폼 준비 안 됨이면 던짐)
 * @param {(roomId: number, body: string, attach: () => object|null, askId: string, stopRepeats: function|null, as?: { command: object|null, op: string }) => unknown} o.ask 묻기 실행(orchestrator.askFromPhone)
 * @param {(roomId: number, image: object|null) => string[]} o.image 옛 폰의 그림 한 장을 보관소에 두고 번호 목록으로(main 의 remoteImage)
 */
export function remoteRoomFiles({ files, ready, ask, image }) {
  /** 폰이 가리킨 받아 둔 파일이 이 방의 보관소에 다 있어야 보내요: 하나라도 없으면 bad_request 로 거절해 폰이 다시 올리게 해요(첨부 없이 메시지만 가지 않게) */
  const check = (roomId, ids = []) => {
    ready(roomId);
    if (!ids.every((id) => files.staged.get(String(id))?.roomId === roomId)) throw Object.assign(localError(t('main.remoteAi.couldntProcessRequest')), { code: 'bad_request', remote: true });
  };
  return {
    roomFileReady: (roomId) => ready(roomId),
    roomFile: (roomId, file) => {
      ready(roomId);
      return files.receive(roomId, { name: file.name, bytes: file.bytes, placeOk: file.placeOk, phone: true });
    },
    roomFileDrop: (id) => files.discard(id),
    roomFileStaged: (id) => files.staged.has(String(id)), // 보내기가 실패했을 때 이미 요청 폴더로 옮긴 번호를 가려 잊게(solo 와 같음)
    roomAskReady: check,
    roomAsk(roomId, body, img, ids = [], askId = '', stopRepeats = null, as = undefined) {
      check(roomId, ids);
      return ask(roomId, body, () => { const all = [...image(roomId, img), ...ids]; return all.length ? files.commit(roomId, all) : null; }, askId, stopRepeats, as);
    },
  };
}
