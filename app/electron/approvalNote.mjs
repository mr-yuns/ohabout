// 승인 요청의 macOS 알림 본문. 내 에이전트의 요청과 서비스 봇·남의 글 확인이 함께 써요(main.mjs askApproval·askForm).
// 명령 첫 줄까지 보이므로 토큰·비밀번호처럼 보이는 값은 가려요. 알림은 잠금 화면과 알림 센터에 남고, 앱 안의 카드에서는 그대로 볼 수 있어요.
// 알림 내용을 아예 숨기는 것은 macOS 의 알림 설정(미리보기 보기)이 해요. 앱에는 따로 둔 설정이 없어요.
import { approvalNotice } from '../src/lib/aiParts.js';
import { maskSecrets } from './secrets.mjs';

const MASKED = /\[가림[^\]\n]*\]?/g; // hangul-ok: the mark maskSecrets leaves in place of a secret
export const hideSecrets = (text) => maskSecrets(text).replace(MASKED, (m) => (m.endsWith(']') ? '•••' : m));
export const approvalNote = (item) => approvalNotice(item, hideSecrets);
