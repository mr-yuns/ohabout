// 방 서버 연결은 방 핵심(app/core/connection.mjs)에 있습니다(폰 앱과 같이 씀). 이 파일은 Mac 의 메인 프로세스가 쓰는 얇은 판입니다:
// Mac 쪽 코드(미리보기·저장·이미지 줄이기)는 받은 바이트를 Node 의 Buffer 로 다루므로, 받은 첨부를 Buffer 로 돌려줍니다(복사하지 않음).
import { Connection as CoreConnection } from '../core/connection.mjs';

export * from '../core/connection.mjs';

const asBuffer = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export class Connection extends CoreConnection {
  async download(path) {
    const out = await super.download(path);
    return { ...out, bytes: asBuffer(out.bytes) };
  }
}
