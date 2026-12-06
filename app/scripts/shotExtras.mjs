// 촬영용 임시 서버에 더하는 설정 화면용 견본(사용자 목록·차단한 사용자·신고·개선 요청). 서버 DB 에 직접 넣어요(화면에 보이기만 하는 자료라 로그인은 못 해요).
// shotWorld.mjs 의 buildWorld 가 끝난 뒤 한 번 부릅니다: seedSettingsExtras({ db, clock }).
import crypto from 'node:crypto';

const iso = (m, d, h, min) => new Date(2026, m - 1, d, h, min, 0).toISOString();
const ghost = (db, { email, name, title, status = 'active', tone = null, at }) => {
  const blob = crypto.randomBytes(8).toString('hex');
  return Number(db.prepare(`INSERT INTO users (email, name, title, tone, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`).run(email, name, title, tone, blob, blob, blob, blob, blob, blob, status, at).lastInsertRowid);
};

export function seedSettingsExtras({ db }) {
  const me = db.prepare("SELECT id FROM users WHERE email LIKE 'me@%'").get()?.id;
  if (!me) return { skipped: 'me 없음' };
  const idOf = (key) => db.prepare('SELECT id FROM users WHERE email LIKE ?').get(`${key}@%`)?.id;
  const song = ghost(db, { email: 'taeo.song@outside.example', name: '송태오', title: '외부 협력', tone: 5, at: iso(11, 20, 10, 0) });
  const ext = ghost(db, { email: 'external@outside.example', name: '외부 사용자', title: '', at: iso(11, 22, 10, 0) });
  ghost(db, { email: 'jimin@example.com', name: '한지민', title: '마케팅', status: 'disabled', tone: 2, at: iso(11, 1, 10, 0) });
  ghost(db, { email: 'doyun@newco.example', name: '한도윤', title: '', status: 'pending', tone: 3, at: iso(12, 5, 9, 0) });
  ghost(db, { email: 'seoa@example.com', name: '윤서아', title: '프론트', status: 'pending', tone: 4, at: iso(12, 4, 15, 0) });
  const block = db.prepare('INSERT INTO user_blocks (user_id, target_id, created_at) VALUES (?, ?, ?)');
  block.run(me, ext, iso(12, 2, 9, 0));
  block.run(me, song, iso(12, 3, 9, 0));
  const report = db.prepare(`INSERT INTO moderation_reports (id, client_id, reporter_id, target_user_id, kind, reason, excerpt, note, consent_version, status, version, created_at, updated_at, closed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`);
  const lee = idOf('lee'); const kim = idOf('kim');
  // 번호는 시안 그대로: 내 신고는 18·12·7(내가 신고), 관리자 목록은 18·17·16·15·12·7
  const rows = [
    [18, me, song, 'message', 'spam', '지금 가입하면 3개월 무료! 링크 눌러 보세요', '같은 글을 여러 채널에 올렸어요.', 'new', 3, iso(12, 1, 9, 14), null],
    [17, kim, ext, 'user', 'harassment', '', '다이렉트 메시지로 계속 연락이 와요.', 'reviewing', 5, iso(11, 30, 18, 40), null],
    [16, lee, null, 'user', 'spam', '', '가입하자마자 광고를 보냈어요.', 'reviewing', 2, iso(11, 28, 10, 20), null],
    [15, lee, lee, 'message', 'privacy', '고객 연락처 목록 첨부합니다', '', 'resolved', 7, iso(11, 26, 14, 2), iso(11, 27, 10, 0)],
    [12, me, ext, 'user', 'harassment', '', '', 'resolved', 3, iso(11, 9, 16, 31), iso(11, 10, 10, 0)],
    [7, me, lee, 'message', 'other', '', '', 'dismissed', 2, iso(10, 22, 11, 5), iso(10, 23, 10, 0)],
  ];
  for (const [id, by, target, kind, reason, excerpt, note, status, version, at, closed] of rows) report.run(id, `shot-${id}`, by, target, kind, reason, excerpt, note, status, version, at, closed || at, closed);
  const park = idOf('park');
  const fb = db.prepare('INSERT INTO feedback (user_id, kind, title, body, app_version, os, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  fb.run(kim, 'issue', '스레드에서 이미지를 붙여 넣으면 두 번 올라가요', '스레드 입력칸에 ⌘V로 이미지를 붙여 넣으면 같은 그림이 두 장 올라가요.', '1.0.40', 'macOS 15.2', 'new', iso(12, 5, 11, 2));
  fb.run(lee, 'request', '작업 흐름 단계에 마감 시각을 붙이고 싶어요', '단계마다 언제까지 끝내야 하는지 적을 수 있으면 좋겠어요.', '1.0.40', 'macOS 15.1', 'seen', iso(12, 4, 10, 0));
  fb.run(idOf('choi'), 'issue', '어두운 화면에서 판정 카드 글자가 흐려요', '판정 카드의 근거 줄이 어두운 화면에서 바탕과 거의 같은 색이라 읽기 어려워요.', '1.0.39', 'macOS 15.2', 'done', iso(11, 28, 10, 0));
  fb.run(park, 'request', '봇 사용 기록을 주별로 보고 싶어요', '지금은 7일·30일 합계만 보여서 어느 주에 많이 불렸는지 알기 어려워요.', '1.0.39', 'macOS 14.6', 'new', iso(11, 25, 10, 0));
  fb.run(lee, 'issue', '폰에서 승인 알림을 눌러도 승인 카드가 안 열려요', '알림을 눌러 앱이 열리면 채널 목록만 보이고 승인 카드로 가지 않아요.', '', 'iOS 18.1', 'seen', iso(11, 21, 10, 0));
  return { users: 3, blocks: 2, reports: rows.length, feedback: 5 };
}
