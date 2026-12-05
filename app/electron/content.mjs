// 내용 잠그기·풀기 계층은 방 핵심(app/core/content.mjs)에 있습니다(폰 앱과 같이 씀). 이 파일은 Mac 의 메인 프로세스가 쓰는 얇은 판입니다:
// Mac 쪽 코드(미리보기·저장·이미지 줄이기·내 AI 에게 넘기는 첨부)는 바이트를 Node 의 Buffer 로 다루므로, 푼 첨부를 Buffer 로 돌려줍니다(복사하지 않음).
import { Content as CoreContent } from '../core/content.mjs';

export * from '../core/content.mjs';

const asBuffer = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export class Content extends CoreContent {
  async downloadFile(roomId, fileId) {
    const out = await super.downloadFile(roomId, fileId);
    return { ...out, bytes: asBuffer(out.bytes) };
  }
}
