// 방 핵심(room core): Mac 앱과 폰 앱이 같이 쓰는 방 관련 처리입니다(docs/mobile-design.md 4.2).
// Electron·Node 전용 API(node:* 모듈, Buffer, process)를 쓰지 않고, 이 폴더의 파일과 @noble 암호 라이브러리만 불러옵니다(app/test/core.test.mjs 가 막음).
//
// 기기마다 넘겨야 하는 것(폰 앱 기준)
//   · fetch·WebSocket: Connection 생성자의 fetch·WebSocket(넘기지 않으면 전역 값). 첨부를 올리고 받는 함수도 Connection 의 upload·download 를 씀
//   · 대화 사본 보관소: Content 의 store(RoomStore 모양). 폰은 MemoryStore 에 IndexedDB 같은 비동기 저장소(backend)와 보관소 열쇠를 넘김
//   · 열쇠 기억의 기기 사본: KeyVault.open 의 local(trustStore 와 같은 모양, 없으면 서버 것만 씀)
//   · 개인 열쇠의 기기 보관(다시 열 때 비밀번호를 묻지 않게): 방 핵심 밖(키체인·키스토어). account.login 이 돌려준 열쇠를 앱이 넣고 꺼냄
//   · 난수: 전역 crypto.getRandomValues(웹 화면·Electron·Node 모두 있음). 큰 첨부는 crypto.subtle 이 있으면 그것으로 계산
export * as e2ee from './e2ee.mjs';
export * as account from './account.mjs';
export { Connection, ApiError, ROOM_PROTO, PHONE_BEAT_MS, isRoomServer, jitter } from './connection.mjs';
export { KeyVault, trustAnswerApplies } from './keys.mjs';
export { Content, KIND, TEXT_MAX, GUIDE_MAX, FILE_MAX, findMentions } from './content.mjs';
export { MemoryStore } from './store.mjs';
export { Emitter } from './events.mjs';
export { checkApi, sameOrigin } from './apiPath.mjs';
export { sealToSelf, openFromSelf, sealSigned, openSigned, RemoteReplay, REMOTE_DIR, REMOTE_BODY_MAX, REMOTE_SKEW_MS, newRemoteId, isRemoteId, sealDrop, openDrop } from './remote.mjs';
