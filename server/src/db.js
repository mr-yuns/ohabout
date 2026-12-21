// 방 서버 저장소: node:sqlite 하나로 계정·방·메시지·결정을 보관합니다.
import { GAME_TABLES_SQL, migrateGameTables } from './games.js';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LEGACY_STAGES } from './stages.js';

// 기다리는 질문의 번호를 구하는 식. 인덱스와 조회에서 같은 식을 사용합니다.
export const QUESTION_LINK_SQL = `CASE kind
  WHEN 'chat' THEN COALESCE(thread_id, json_extract(meta, '$.replyTo'))
  WHEN 'ai_draft' THEN parent_id
  WHEN 'decision' THEN json_extract(meta, '$.questionId')
  WHEN 'ai_note' THEN CASE WHEN json_extract(meta, '$.error') = 1 THEN json_extract(meta, '$.replyTo') END
END`;

// 종단간 암호화(docs/e2ee-design.md)에서 쓰는 열과 표
//   users.login_hash        로그인용 값의 SHA-256("sha256:<16진수>"). 서버는 비밀번호를 받지 않고, 앱이 비밀번호로 계산한 로그인용 값만 받습니다.
//   users.kdf_salt·kdf_n    앱이 비밀번호로 값을 계산할 때 쓰는 소금값(16진수)과 세기(scrypt N). 로그인 전에 앱에 내줍니다.
//   users.public_key        공개 열쇠(X25519, base64url). 다른 구성원의 앱이 이 사람용으로 열쇠를 잠글 때 씁니다.
//   users.enc_private_key   열쇠 푸는 값으로 잠근 개인 열쇠. 서버는 풀 수 없습니다.
//   users.sign_public_key   공개 서명 열쇠(Ed25519, base64url). 이 사람이 건넨 열쇠의 서명을 다른 앱이 확인할 때 씁니다.
//   users.enc_sign_key      열쇠 푸는 값으로 잠근 서명 열쇠. 서버는 풀 수 없습니다.
//   space_keys              (공간, 열쇠 번호, 받는 사람) → 그 사람의 공개 열쇠로 잠근 공간 열쇠
//   room_keys               (방, 열쇠 번호, 받는 사람) → 잠근 방 열쇠. 받는 사람이 0 이면 공간 열쇠로 잠근 것(공개 방)이고,
//                           space_key_version 이 잠근 공간 열쇠의 번호입니다.
//     두 표의 created_by·sig  건넨 사람과 그 사람의 서명(받는 앱이 확인). prev·proof 는 앞 번호의 열쇠로 만든 증거
//                           (새 번호를 만든 사람이 앞 번호의 열쇠를 알고 있었다는 것. 앱이 확인하고 서버는 보관만 함)
//   key_requests            열쇠를 아직 받지 못한 사람(kind 는 'space' 나 'room'). 열쇠를 가진 구성원의 앱이 보고 건네줍니다.
//                           review 는 "사람의 확인이 필요함" 표시입니다(화면 안내용. 건넬지는 앱과 사람이 정합니다).
//   key_trust               사람마다 하나: 그 사람의 앱이 내 열쇠로 잠가 맡겨 둔 "열쇠 기억"(다른 사람의 열쇠를 처음 본 값 등).
//                           서버는 풀 수 없고, version 은 여러 Mac 이 서로 덮어쓰지 않게 하는 순서 번호입니다.
//   key_pins                사람마다 하나: 함께 있는 사람들의 열쇠 묶음을 처음 본 값의 지문(사람마다 16바이트)만 내 열쇠로 잠가 맡겨 둔 것.
//                           key_trust 와 따로 둡니다(크기가 커도 열쇠 기억을 넘치게 하지 않고, 옛 앱이 열쇠 기억을 다시 쓸 때 지우지 않게).
//   users.keys_seq          그 사람의 열쇠 묶음이 마지막으로 바뀐 순번(서버 전체에서 하나씩 늘어나는 번호: 만들 때, 비밀번호 재설정). 앱이 바뀐 사람만 받는 기준
//                           (/api/keys/people?since). 시각이 아니라 순번이라 서버 시각이 뒤로 가도 빠뜨리지 않고, 만든·재설정한 때를 알려 주지 않아요
//   users.key_previous      재설정 증거(key_replacement_proof)로 바꾼 사람의 바로 앞 열쇠 묶음. 앱이 기억한 지문과 견줘 증거를 확인하는 데만 씁니다
//   spaces.key_version·rooms.key_version  지금 열쇠의 번호. 내려가지 않습니다(남은 줄에서 계산하지 않고 따로 적어 둠).
//   spaces.key_stale·rooms.key_stale  구성원이 빠져서 다음 글부터 새 열쇠(번호 +1)를 써야 한다는 표시
// 내용은 앱이 방 열쇠로 잠가 올린 값만 둡니다(서버는 풀 수 없습니다). 잠근 열쇠의 번호를 옆 열(key_version)에 둡니다.
//   messages.body·key_version       글·댓글·질문·AI 답·판정 요청·판정 글(제목·조사한 곳·첨부의 이름과 열쇠까지 한 덩어리로 잠김).
//                                   서버가 만드는 안내 글(kind 가 system)만 평문이고 key_version 이 0 입니다.
//   decisions.body·key_version      판정의 제목·메모. 서버가 닫은 요청(superseded·closed)은 비어 있습니다.
//   artifacts.body·key_version      산출물의 종류·제목·주소·참고 번호
//   tasks.body·key_version          할 일의 제목·메모(맡은 사람이 잠금). 단계·상태·순서는 서버가 아는 값입니다(docs/flow-design.md 3절).
//   stage_passes.body·key_version   "이 단계에서 할 일 없음" 표시의 이유 한 줄(표시한 사람이 잠금). 누가 어느 단계에 표시했는지는 서버가 아는 값입니다.
//   rooms.ai_guide·ai_guide_key     방별 AI 지침
//   rooms.link·link_key             방별 참고 링크(http·https 주소)
//   rooms.direction·direction_key   방별 단계 방향(단계마다 만들 것·정할 사람·끝의 모습. 방 열쇠로 잠김). direction_rev·direction_by·direction_at 은 서버가 아는 값입니다.
//   direction_answers.rows·note     구성원이 방향의 줄마다 한 답(agree·change·object)은 평문 값, 덧붙인 말(note)은 방 열쇠로 잠김. 누가 어느 판에 답했는지는 서버가 아는 값입니다.
//   files                           크기만 둡니다. 내용은 파일마다 다른 열쇠로 잠긴 채 디스크에 있고, 이름·종류·그 열쇠는 글 안에 잠겨 있습니다.
// 서버는 잠긴 글과 첨부를 방이 삭제될 때까지 보관합니다(docs/e2ee-design.md 0절). 각자의 Mac 에 있는 것은 사본입니다.
//   members.from_id                 이 번호보다 큰 글만 이 사람에게 줍니다(방을 만들 때부터 있던 사람은 0).
//                                   들어오기 전의 글은 줄도 내용도 주지 않습니다.
//   messages.body_rev               내용의 판 번호. 글을 고칠 때마다 1 씩 오릅니다.
//   receipts                        (글, 사람) → 옛 앱(0.5.48 까지)이 "받았다"고 알린 내용의 판 번호. 적어만 두고 삭제 판정에는 쓰지 않습니다
//                                   (옛 앱의 따라잡기가 끝나게 하는 데만 씀). 옛 앱이 없어지면 지웁니다.

// 세션 토큰은 DB 에 원문으로 두지 않고 SHA-256 값만 둡니다(DB 나 백업을 읽은 사람이 그 값으로 로그인할 수 없게).
// 앞에 붙인 "sha256:" 으로 이미 바꾼 줄인지 구분합니다.
export const sessionKey = (token) => 'sha256:' + createHash('sha256').update(String(token)).digest('hex');

export const SCHEMA_VERSION = 2;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  status_text TEXT NOT NULL DEFAULT '',
  tone INTEGER,
  photo TEXT NOT NULL DEFAULT '',
  photo_v INTEGER NOT NULL DEFAULT 0,
  login_hash TEXT NOT NULL,
  kdf_salt TEXT NOT NULL,
  kdf_n INTEGER NOT NULL,
  public_key TEXT NOT NULL,
  enc_private_key TEXT NOT NULL,
  sign_public_key TEXT NOT NULL,
  enc_sign_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
/* sid: 기기 목록에서 세션을 가리키는 번호(토큰과 무관한 무작위 값). client: 'mac'·'mobile'. device: 기기 이름(앱이 알려 줌, 60자). */
/* label: 사람이 기기 목록에서 바꾼 이름(60자, 비어 있으면 device). 앱이 소켓마다 알려 주는 device 가 덮어쓰지 않게 따로 둡니다. */
/* install: 앱 설치마다 무작위로 만든 번호의 SHA-256(로그인 때 앱이 보냄, 옛 앱은 ''). 바꾼 기기 이름을 다시 로그인한 같은 설치에만 이어 줍니다. */
/* last_seen: 마지막으로 쓴 때(1분 단위로만 고침). 폰 세션은 쓸 때마다 만료가 늘어납니다(server.js 의 touchSession). */
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  sid TEXT,
  client TEXT NOT NULL DEFAULT 'mac',
  device TEXT NOT NULL DEFAULT '',
  last_seen TEXT,
  label TEXT NOT NULL DEFAULT '',
  install TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'discussion',
  visibility TEXT NOT NULL DEFAULT 'private',
  stage TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL DEFAULT '',
  ai TEXT NOT NULL DEFAULT 'none',
  ai_status TEXT NOT NULL DEFAULT 'offline',
  last_read_id INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE TABLE IF NOT EXISTS room_invite_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  issued_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  accepted_at TEXT,
  accepted_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS room_invite_links_room ON room_invite_links(room_id, id);
CREATE INDEX IF NOT EXISTS room_invite_links_closed ON room_invite_links(COALESCE(revoked_at, accepted_at, expires_at));
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  kind TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES users(id),
  author_is_ai INTEGER NOT NULL DEFAULT 0,
  author_role TEXT,
  target_user_id INTEGER,
  parent_id INTEGER,
  body TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}',
  deleted INTEGER NOT NULL DEFAULT 0,
  edited_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_room ON messages(room_id, id);
CREATE INDEX IF NOT EXISTS messages_target ON messages(target_user_id, kind);
/* 원문이 물리적으로 제거되면 번호를 비워, 예전 요청이 글을 다시 만들지 않도록 합니다. */
CREATE TABLE IF NOT EXISTS message_client_receipts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  first_id INTEGER UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
  message_ids TEXT NOT NULL,
  PRIMARY KEY (user_id, room_id, client_id)
);
CREATE TRIGGER IF NOT EXISTS erase_message_receipt BEFORE DELETE ON messages BEGIN
  UPDATE message_client_receipts SET first_id = NULL, message_ids = '[]' WHERE first_id = OLD.id;
END;
CREATE TABLE IF NOT EXISTS artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  body TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  stage_id TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo',
  by_ai INTEGER NOT NULL DEFAULT 0,
  question_id INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  done_at TEXT,
  stage_seq INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS task_wait_receipts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  question_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, room_id, task_id, client_id)
);
CREATE TABLE IF NOT EXISTS plan_approve_receipts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  task_count INTEGER NOT NULL DEFAULT 0,
  question_count INTEGER NOT NULL DEFAULT 0,
  reused_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, room_id, client_id)
);
CREATE INDEX IF NOT EXISTS task_wait_receipts_question ON task_wait_receipts(question_id);
CREATE INDEX IF NOT EXISTS tasks_room ON tasks(room_id, stage_id);
CREATE TABLE IF NOT EXISTS stage_passes (
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  stage_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  by_ai INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  stage_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, stage_id, user_id)
);
CREATE TABLE IF NOT EXISTS direction_answers (
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  rev INTEGER NOT NULL,
  rows TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  note_key INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id, rev)
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  request_id INTEGER NOT NULL UNIQUE,
  body TEXT NOT NULL DEFAULT '',
  key_version INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL,
  decided_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS decision_answer_snapshots (
  request_id INTEGER PRIMARY KEY REFERENCES decisions(request_id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  body_rev INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS decision_answer_snapshots_message ON decision_answer_snapshots(message_id);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  size INTEGER NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  message_id INTEGER,
  upload_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS files_message ON files(message_id);
CREATE TABLE IF NOT EXISTS reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
/* 투표: 글(meta.poll 이 있는 일반 글)마다 누가 몇 번째 선택지를 골랐는지. 질문·선택지 글자는 잠긴 본문 안에만 있습니다. */
CREATE TABLE IF NOT EXISTS poll_votes (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  choice INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, choice)
);
CREATE TABLE IF NOT EXISTS pins (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id),
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  pinned_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS pins_room ON pins(room_id);
CREATE TABLE IF NOT EXISTS receipts (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  body_rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
CREATE TABLE IF NOT EXISTS room_prefs (
  user_id INTEGER NOT NULL REFERENCES users(id),
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  favorite INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, room_id)
);
CREATE TABLE IF NOT EXISTS thread_reads (
  user_id INTEGER NOT NULL REFERENCES users(id),
  thread_id INTEGER NOT NULL REFERENCES messages(id),
  last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, thread_id)
);
CREATE TABLE IF NOT EXISTS spaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS space_members (
  space_id INTEGER NOT NULL REFERENCES spaces(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  is_admin INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (space_id, user_id)
);
CREATE INDEX IF NOT EXISTS space_members_user ON space_members(user_id);
CREATE TABLE IF NOT EXISTS space_keys (
  space_id INTEGER NOT NULL REFERENCES spaces(id),
  version INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  wrapped TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  sig TEXT NOT NULL,
  prev INTEGER NOT NULL DEFAULT 0,
  proof TEXT NOT NULL DEFAULT '',
  history_proof TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (space_id, version, user_id)
);
CREATE INDEX IF NOT EXISTS space_keys_user ON space_keys(user_id);
CREATE TABLE IF NOT EXISTS room_keys (
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  version INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  space_key_version INTEGER,
  wrapped TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  sig TEXT NOT NULL,
  prev INTEGER NOT NULL DEFAULT 0,
  proof TEXT NOT NULL DEFAULT '',
  history_proof TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, version, user_id)
);
CREATE INDEX IF NOT EXISTS room_keys_user ON room_keys(user_id);
CREATE TABLE IF NOT EXISTS key_requests (
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  review INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind, target_id, user_id)
);
/* 서버가 직접 활성화한 가입자의 기본 공간 열쇠 자동 전달 자격. 공개 열쇠와 HMAC 증명을 함께 묶어 둡니다. */
CREATE TABLE IF NOT EXISTS signup_default_grants (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  space_id INTEGER NOT NULL REFERENCES spaces(id),
  public_key TEXT NOT NULL,
  sign_public_key TEXT NOT NULL,
  proof TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS key_trust (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  version INTEGER NOT NULL,
  blob TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS key_pins (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  version INTEGER NOT NULL,
  blob TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id INTEGER,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_id INTEGER,
  target_name TEXT NOT NULL DEFAULT '',
  space_id INTEGER,
  space_name TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  app_version TEXT NOT NULL DEFAULT '',
  os TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS feedback_files (
  id TEXT PRIMARY KEY,
  feedback_id INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feedback_files_item ON feedback_files(feedback_id);
CREATE TABLE IF NOT EXISTS moderation_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  target_user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('message', 'user')),
  room_id INTEGER,
  message_id INTEGER,
  body_rev INTEGER,
  reason TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  note TEXT NOT NULL,
  consent_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  version INTEGER NOT NULL DEFAULT 1,
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (reporter_id, client_id)
);
CREATE INDEX IF NOT EXISTS moderation_reports_reporter ON moderation_reports(reporter_id, id DESC);
CREATE INDEX IF NOT EXISTS moderation_reports_target ON moderation_reports(target_user_id);
CREATE TABLE IF NOT EXISTS user_blocks (
  user_id INTEGER NOT NULL REFERENCES users(id),
  target_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_id),
  CHECK (user_id <> target_id)
);
CREATE INDEX IF NOT EXISTS user_blocks_target ON user_blocks(target_id);
/* 파일은 DB 커밋 뒤 지웁니다. 중간에 서버가 끊겨도 다음 처리에서 경로를 다시 찾습니다. */
CREATE TABLE IF NOT EXISTS account_deletion_files (
  kind TEXT NOT NULL CHECK (kind IN ('room', 'feedback')),
  scope_id INTEGER NOT NULL,
  file_id TEXT NOT NULL,
  PRIMARY KEY (kind, scope_id, file_id)
);
CREATE TABLE IF NOT EXISTS account_deletion_feedback_exports (
  feedback_id INTEGER PRIMARY KEY,
  issue_url TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS previous_author_lookups (
  user_id INTEGER NOT NULL REFERENCES users(id),
  lookup TEXT NOT NULL,
  PRIMARY KEY (user_id, lookup)
);
CREATE TABLE IF NOT EXISTS login_failures (
  email TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
/* 상태 확인(/api/health)과 서버 자체 감시가 DB 에 실제로 쓸 수 있는지 보는 한 줄짜리 표입니다. */
CREATE TABLE IF NOT EXISTS health_probe (id INTEGER PRIMARY KEY CHECK (id = 1), at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS known_logins (
  email TEXT NOT NULL,
  ip TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (email, ip)
);
/* 내 진행 방식: 사람마다 저장해 두고 새 방을 만들 때 고르는 진행 단계·작업 흐름·AI 지침 서식. 본인만 읽고 씁니다. */
/* 방 열쇠로 잠그지 않는 평문입니다(방 설명처럼 서버가 볼 수 있음). stages 는 [{ label, roles }] JSON(id 없음), name_key 는 겹침 검사용 소문자 이름. */
/* link 는 새 방 창에서 링크 칸을 보일지(1)입니다. 링크 값은 담지 않습니다. */
CREATE TABLE IF NOT EXISTS stage_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  stages TEXT NOT NULL,
  flow INTEGER NOT NULL DEFAULT 1,
  guide TEXT NOT NULL DEFAULT '',
  link INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS stage_presets_name ON stage_presets(user_id, name_key);
/* 가입 인증번호(server/deploy.md "회사와 가입 확인"). 메일 주소 대신 그 해시(email_key)로 찾고, 번호도 해시(code_hash)로만 둡니다. */
/* tries 는 틀린 횟수(5번이면 그 번호는 무효), expires_at 은 보낸 때에서 10분 뒤입니다. */
CREATE TABLE IF NOT EXISTS signup_codes (
  email_key TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
/* 인증번호를 보낸 기록(횟수 제한용): 메일 해시와 접속 주소, 보낸 때. 하루가 지난 줄은 지웁니다. */
CREATE TABLE IF NOT EXISTS signup_code_log (
  email_key TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS signup_code_log_email ON signup_code_log(email_key, at);
CREATE INDEX IF NOT EXISTS signup_code_log_ip ON signup_code_log(ip, at);
/* 메일 주소 전체로 찾은 사람(spaceId 없이 찾는 옛 앱의 사람 찾기). 찾은 사람(user_id)이 찾은 상대(target_id)를 한동안 1:1 대화·초대·사진으로 볼 수 있게 둡니다. */
CREATE TABLE IF NOT EXISTS user_lookups (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_id)
);
/* 회사별 설정: auto_approve 가 1 이면 회사 관리자가 있는 회사의 가입자 중 이메일 인증번호를 거친 사람은 승인 없이 바로 들어옵니다(기본 0). */
/* 폰 알림을 받을 기기: 로그인 세션 하나에 하나. session_key 는 세션 토큰의 SHA-256(sessions.token 과 같은 값, 원문은 두지 않음)이라 */
/* 로그아웃·만료 정리·기기별 로그아웃·계정 중지로 세션 줄이 지워지면 함께 지워집니다(ON DELETE CASCADE). */
CREATE TABLE IF NOT EXISTS push_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  session_key TEXT NOT NULL UNIQUE REFERENCES sessions(token) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS push_devices_user ON push_devices(user_id);
/* 사용자별 서버 설정. push 는 폰 알림 설정 JSON({ enabled, scope, quiet, tz, deferToMac }). */
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  push TEXT NOT NULL DEFAULT '{}'
);
/* 사용자별 설정 한 줄에 하나(키마다): Mac·폰이 함께 쓰는 값(즐겨찾는 사람·대화 그룹). value 는 JSON, updated_at 은 ISO 시각(마지막에 쓴 것이 이김). */
CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER NOT NULL REFERENCES users(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS org_settings (
  domain TEXT PRIMARY KEY,
  auto_approve INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id)
);
`;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 3000');
  try {
    assertLegacyBotsRetired(db);
  } catch (error) {
    db.close();
    throw error;
  }
  // secure_delete: 지운 값(내용을 지운 글의 잠긴 본문 등)이 DB 파일의 빈 자리에 남지 않게 0 으로 덮습니다.
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
  // synchronous=NORMAL(WAL): 커밋마다 fsync 하지 않고 체크포인트 때만 해요. 전원이 나가면 마지막 커밋 몇 개를 잃을 수 있지만
  // DB 가 깨지지는 않아요(소유자 결정, 2026-12-17). 꼭 남아야 하는 쓰기는 따로 FULL 로 해요(svcSeal 열쇠 교체, 계정 삭제 기록 파일).
  // 체크포인트는 SQLite 기본값(WAL 1000쪽 ≈ 4MB 마다 자동)을 그대로 쓰고, 한꺼번에 많이 쓴 뒤 커진 WAL 파일은 64MB 로 줄여 둬요.
  db.exec('PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 1000; PRAGMA journal_size_limit = 67108864;');
  const hasUsers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  const hasMeta = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  if (hasUsers && !hasMeta) {
    throw new Error(`이전 판(시험판) DB예요. 새 DB 경로를 쓰거나 파일을 옮겨 두세요: ${path}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  // 종단간 암호화를 넣기 전의 계정 표(비밀번호 해시를 서버가 보관하던 모양)는 새 모양으로 다시 만듭니다.
  // 그때의 계정은 로그인용 값과 열쇠가 없어 쓸 수 없으므로, 계정이 하나라도 남아 있으면 열지 않습니다(조용히 못 쓰는 계정이 남지 않게).
  if (hasUsers && db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'password_hash')) {
    if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n) {
      throw new Error(`종단간 암호화를 넣기 전에 만든 계정이 남아 있는 DB예요. 그 계정들은 새 방식으로 로그인할 수 없어요. 새 DB 경로를 쓰거나 파일을 옮겨 두세요: ${path}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    }
    db.exec('DROP TABLE users');
  }
  dropUnsignedKeys(db, path);
  dropPlainContent(db, path);
  db.exec(SCHEMA);
  db.exec(GAME_TABLES_SQL); // 대화방 게임 표(games.js). 옛 DB 에도 CREATE IF NOT EXISTS 로 더해져요.
  migrateGameTables(db); // 게임 표에 나중에 더한 열(cancel_reason)
  for (const table of ['space_keys', 'room_keys']) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === 'history_proof')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN history_proof TEXT`);
    }
  }
  // 기존 폰은 OS가 표시하는 일반 푸시를 유지합니다. 새 네이티브 복호화 기기만 1.
  const pushColumns = db.prepare('PRAGMA table_info(push_devices)').all().map((column) => column.name);
  if (!pushColumns.includes('preview_version')) db.exec('ALTER TABLE push_devices ADD COLUMN preview_version INTEGER NOT NULL DEFAULT 0');
  // 알림 문구의 언어(언어 팩 코드). 비어 있으면(옛 폰) 한국어.
  if (!pushColumns.includes('lang')) db.exec('ALTER TABLE push_devices ADD COLUMN lang TEXT');
  const cols = db.prepare('PRAGMA table_info(login_failures)').all().map((c) => c.name);
  if (!cols.includes('ip')) db.exec("ALTER TABLE login_failures ADD COLUMN ip TEXT NOT NULL DEFAULT ''");
  const fileCols = db.prepare('PRAGMA table_info(files)').all().map((c) => c.name);
  if (!fileCols.includes('upload_id')) db.exec('ALTER TABLE files ADD COLUMN upload_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS files_upload ON files(room_id, uploaded_by, upload_id) WHERE upload_id IS NOT NULL');
  // 알림 끔(키워드만): room_prefs.mute_off=1 이면 muted=1 과 함께 켭니다. 옛 앱은 muted 만 읽어 "알림 끔(멘션·질문은 옴)"으로 보이고 깨지지 않아요.
  const prefCols = db.prepare('PRAGMA table_info(room_prefs)').all().map((c) => c.name);
  if (!prefCols.includes('mute_off')) db.exec('ALTER TABLE room_prefs ADD COLUMN mute_off INTEGER NOT NULL DEFAULT 0');
  const mcols = db.prepare('PRAGMA table_info(members)').all().map((c) => c.name);
  // ai_from_id: 이 사람이 방에서 AI 를 켠 시점의 마지막 메시지 번호. 그 뒤에 온 질문만 AI 가 맡습니다.
  if (!mcols.includes('ai_from_id')) db.exec('ALTER TABLE members ADD COLUMN ai_from_id INTEGER NOT NULL DEFAULT 0');
  // thread_floor: 이 번호까지의 스레드 댓글은 읽은 것으로 칩니다("모두 읽음", 방에 들어온 시점).
  if (!mcols.includes('thread_floor')) db.exec('ALTER TABLE members ADD COLUMN thread_floor INTEGER NOT NULL DEFAULT 0');
  // from_id: 이 번호보다 큰 글만 이 사람에게 줍니다(방에 들어온 때의 마지막 글 번호).
  if (!mcols.includes('from_id')) db.exec('ALTER TABLE members ADD COLUMN from_id INTEGER NOT NULL DEFAULT 0');
  // ai_chosen: 이 사람이 이 방의 AI(안 씀 포함)를 스스로 정했는지. 초대로 들어온 줄은 0 이고, 본인이 방에 들어가거나 역할·AI 를 저장하면 1.
  // 앱이 "아직 정하지 않은 방"만 기본 AI로 맞추는 데 씁니다(다른 Mac·재설치 뒤에도 일부러 '안 씀'으로 둔 방을 덮어쓰지 않게).
  // 열을 처음 더할 때만, 이미 역할이나 AI 가 있는 줄을 정한 것으로 채웁니다.
  if (!mcols.includes('ai_chosen')) {
    db.exec('ALTER TABLE members ADD COLUMN ai_chosen INTEGER NOT NULL DEFAULT 0');
    db.exec("UPDATE members SET ai_chosen = 1 WHERE ai != 'none' OR role != ''");
  }
  // bot_others: 이 방에서 "다른 사람이 내 봇 부르기"를 따로 정했는지(docs/features.md "봇"). NULL 이면 설정의 기본값(user_settings 'bot'.others)을 따르고,
  // 'members'(방 구성원 모두)·'off'(받지 않음)이면 이 방에서는 그 값이 기본값보다 앞서요.
  if (!mcols.includes('bot_others')) db.exec('ALTER TABLE members ADD COLUMN bot_others TEXT');
  // ai_pinned: 이 방의 봇 플랫폼(members.ai)을 이 방에서 따로 정했는지(docs/features.md "봇"). 0 이면 봇 기본 플랫폼(user_settings 'bot'.platform)을 따라
  // 기본 플랫폼을 바꿀 때(PUT /api/me/bot { platform }) 함께 바뀌고, 1 이면 이 방에서 고른 값을 지켜요.
  // 열을 처음 더할 때는 지금까지 사람이 고른 값을 지키려고 모두 1로 채워요. 새 앱이 처음 켤 때 기본 플랫폼과 같은 방을 0으로 풀어요(POST /api/me/bot/unpin).
  if (!mcols.includes('ai_pinned')) {
    db.exec('ALTER TABLE members ADD COLUMN ai_pinned INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE members SET ai_pinned = 1');
  }
  // agent: 이 방의 흐름에 작업 공간 에이전트로 참여하는지('on'·'off'). NULL 이면 정하지 않은 옛 구성원이라 봇이 켜져 있으면 참여하는 예전 규칙을 따라요.
  if (!mcols.includes('agent')) db.exec('ALTER TABLE members ADD COLUMN agent TEXT');
  // 나만 읽는 잠긴 값(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 방 기억(key 'botmem:<방>')처럼 내 모든 기기가 같이 쓰되 서버는 읽지 못하는 값이에요.
  // body 는 앱이 내 공개 열쇠로 잠근 값(app/core/sealed.mjs)이고, 서버는 크기와 판 번호(rev)·바꾼 시각만 봐요.
  db.exec(`CREATE TABLE IF NOT EXISTS user_sealed (
    user_id INTEGER NOT NULL REFERENCES users(id),
    key TEXT NOT NULL,
    rev INTEGER NOT NULL,
    body TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  )`);
  // 내 메모(홈 대시보드, app/core/memos.mjs): 사람마다 나만 보는 글 메모. 글(sealed)은 앱이 내 공개 열쇠로 잠근 값(키 memo:<메모 번호>)이라
  // 서버는 읽지 못하고, 번호(앱이 만든 22자)·고정·판 번호·만든 때·고친 때만 평문이에요. 새 표라 운영 DB 에는 줄이 없는 채로 생겨요.
  db.exec(`CREATE TABLE IF NOT EXISTS memos (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    sealed TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 1,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS memos_user ON memos (user_id, pinned, created_at)');
  // 작업 공간(docs/features.md "작업 공간"): 방 × 사람마다 한 줄. 있는지·상태·플랫폼만 평문이고, 보이기용 값(이름·브랜치 이름·최근 요약)은
  // 주인의 열쇠로 잠근 sealed(app/core/sealed.mjs, 키 ws:<방>)예요. 폴더 경로·세션 번호는 서버에 오지 않아요. 작업 공간을 열지 않은 방에는 줄이 없어요.
  db.exec(`CREATE TABLE IF NOT EXISTS room_workspaces (
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    state TEXT NOT NULL,
    platform TEXT NOT NULL,
    rev INTEGER NOT NULL,
    sealed TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (room_id, user_id)
  )`);
  // 채팅방 봇(채널마다 하나, server/src/roomBot.js): 켬/끔·이름(채널 제목처럼 평문, 비우면 앱이 기본 이름으로 그림)·판 번호만 둬요.
  // rev 는 봇 설정이나 항목이 바뀔 때마다 올라요(구성원 앱이 실시간 알림 room.bot.changed 를 받고 다시 읽음). 다이렉트 메시지에는 줄이 없어요.
  db.exec(`CREATE TABLE IF NOT EXISTS room_bots (
    room_id INTEGER PRIMARY KEY REFERENCES rooms(id),
    enabled INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL DEFAULT '',
    rev INTEGER NOT NULL DEFAULT 0,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL
  )`);
  // 채팅방 봇의 항목: 입장 인사(join)·나감 문구(leave)는 방마다 하나, 매크로(macro)는 30개까지(roomBot.js ROOM_MACROS_MAX).
  // 문구·매크로 이름·설명은 앱이 방 열쇠로 잠근 sealed(core/content.mjs 의 room.bot)라 서버는 읽지 못해요. key_version 은 그 열쇠 번호,
  // sealed_by 는 잠근 사람(앱이 잠긴 안의 by 와 맞춰 봄)이에요. mode 는 매크로의 동작(text: 서버가 문구를 바로 올림, agent: 부른 사람의 봇이 일함).
  db.exec(`CREATE TABLE IF NOT EXISTS room_bot_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    kind TEXT NOT NULL CHECK (kind IN ('join', 'leave', 'macro')),
    mode TEXT NOT NULL DEFAULT 'text' CHECK (mode IN ('text', 'agent')),
    enabled INTEGER NOT NULL DEFAULT 1,
    sealed TEXT NOT NULL,
    key_version INTEGER NOT NULL,
    sealed_by INTEGER REFERENCES users(id),
    rev INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS room_bot_items_room ON room_bot_items (room_id, kind, sort, id)');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS room_bot_items_one ON room_bot_items (room_id, kind) WHERE kind != 'macro'");
  // 사람의 봇(docs/features.md "봇"): 계정이 아니라 사람에게 딸린 이름표예요. 별칭은 다른 사람이 @별칭 으로 불러야 해서 평문으로 둬요.
  // alias_key 는 겹침 확인용 정규화 값(NFKC·공백 없앰·소문자, server.js botNameKey 와 같음)이에요.
  db.exec(`CREATE TABLE IF NOT EXISTS personal_bots (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    alias TEXT NOT NULL,
    alias_key TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  // 봇 사용 기록: 다른 사람이 내 봇을 부른 것(kind 'call')과 다른 사람이 정한 게임 심판 판정(kind 'referee')을 한 줄씩 남겨요.
  // 누가 누구의 봇을 언제 불렀는지만 두고 내용은 두지 않아요. 한도에는 쓰지 않고 설정 › 봇 › 사용 기록에만 써요. 90일이 지난 줄은 지워요.
  db.exec(`CREATE TABLE IF NOT EXISTS bot_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    caller_id INTEGER NOT NULL,
    room_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS bot_calls_owner ON bot_calls(owner_id, at)');
  db.exec('CREATE INDEX IF NOT EXISTS bot_calls_at ON bot_calls(at)');
  // delete_sig: 지운 글에 글쓴이의 앱이 남긴 서명([방, 글, 글 식별자]). 받는 앱이 확인한 뒤에만 자기 Mac 에 받아 둔 내용을 지웁니다.
  if (!db.prepare('PRAGMA table_info(messages)').all().some((c) => c.name === 'delete_sig')) db.exec('ALTER TABLE messages ADD COLUMN delete_sig TEXT');
  const msgCols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  // body_rev: 내용의 판 번호(고칠 때마다 +1). 받았다는 확인을 판마다 따로 셉니다.
  if (!msgCols.includes('body_rev')) db.exec('ALTER TABLE messages ADD COLUMN body_rev INTEGER NOT NULL DEFAULT 0');
  // 서버가 아직 내용을 갖고 있는 글만 훑는 조회(전달할 글, 모두 받은 글 찾기)가 메시지 전체를 읽지 않게 합니다.
  db.exec("CREATE INDEX IF NOT EXISTS messages_held ON messages(id) WHERE body != '' AND deleted = 0 AND kind != 'system'");
  // thread_id: 스레드 댓글이면 원글 번호. 방 본문에는 원글만 보이고 댓글은 스레드에서 봅니다.
  if (!msgCols.includes('thread_id')) db.exec('ALTER TABLE messages ADD COLUMN thread_id INTEGER');
  db.exec(`CREATE INDEX IF NOT EXISTS messages_ai_mentions ON messages(room_id, id)
    WHERE kind = 'chat' AND deleted = 0 AND json_type(meta, '$.aiMentions') = 'array'`);
  // 이전 버전의 호출에도 이미 게시된 답변 영수증을 반영합니다. 상태가 없는 원문만 보완합니다.
  db.exec(`UPDATE messages AS m SET meta = json_set(meta, '$.aiMentionStates', json(
    (SELECT json_group_object(a.value, CASE WHEN rc.client_id IS NULL THEN 'pending' ELSE 'answered' END)
     FROM json_each(m.meta, '$.aiMentions') a LEFT JOIN message_client_receipts rc ON rc.room_id=m.room_id
      AND rc.user_id=a.value AND rc.client_id=('ai-mention-' || m.id || '-' || a.value))))
    WHERE kind='chat' AND deleted=0 AND json_valid(meta)=1 AND json_type(meta, '$.aiMentions')='array' AND json_type(meta, '$.aiMentionStates') IS NULL`);
  // 1.0.29의 복구는 상태 객체를 한 번 더 문자열로 감쌌습니다. 그 행만 객체로 되돌리고, 정상 객체는 보존합니다.
  // 구버전이 JSON 객체를 문자열로 저장한 원문만 복구한다. 사용자가 이미 결정한 상태는 유지한다.
  db.exec(`UPDATE messages SET meta = json_set(meta, '$.aiMentionStates', json(json_extract(meta, '$.aiMentionStates')))
    WHERE kind = 'chat' AND deleted = 0 AND json_type(meta, '$.aiMentions') = 'array'
      AND json_type(meta, '$.aiMentionStates') = 'text'
      AND CASE WHEN json_valid(json_extract(meta, '$.aiMentionStates'))
               THEN json_type(json_extract(meta, '$.aiMentionStates')) END = 'object'`);
  db.exec('CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, id)');
  db.exec(`CREATE INDEX IF NOT EXISTS messages_question_activity ON messages(room_id, (${QUESTION_LINK_SQL}), author_id, id)
    WHERE deleted = 0 AND (${QUESTION_LINK_SQL}) IS NOT NULL`);
  // 방 목록의 스레드 안 읽은 수(#18): 방의 댓글만 번호 순으로 훑고(원글은 건너뜀), 어떤 사람이 그 스레드에 지우지 않은 댓글을 달았는지 바로 찾습니다.
  db.exec('CREATE INDEX IF NOT EXISTS messages_replies ON messages(room_id, id) WHERE thread_id IS NOT NULL');
  db.exec('CREATE INDEX IF NOT EXISTS messages_thread_authors ON messages(thread_id, author_id) WHERE thread_id IS NOT NULL AND deleted = 0');
  db.exec("CREATE INDEX IF NOT EXISTS messages_drafts_by_author ON messages(parent_id, author_id) WHERE kind = 'ai_draft' AND deleted = 0");
  db.exec(`CREATE INDEX IF NOT EXISTS messages_replies_to_by_author ON messages(json_extract(meta, '$.replyTo'), author_id)
    WHERE kind = 'chat' AND deleted = 0 AND json_extract(meta, '$.replyTo') IS NOT NULL`);
  // 방의 첨부·판정 기록, 사람의 열쇠 요청, 회사(메일 도메인)의 사람 찾기가 표 전체를 훑지 않게 합니다(이미 있으면 그대로).
  db.exec('CREATE INDEX IF NOT EXISTS artifacts_room ON artifacts(room_id)');
  db.exec('CREATE INDEX IF NOT EXISTS decisions_room ON decisions(room_id, id)');
  db.exec('CREATE INDEX IF NOT EXISTS key_requests_user ON key_requests(user_id)');
  db.exec("CREATE INDEX IF NOT EXISTS users_domain ON users(substr(email, instr(email, '@') + 1))");
  // done_at: 요청을 끝냄(done)으로 바꾼 때(끝낸 지 오래된 요청의 첨부를 지우는 데 씀). 끝내기 전이면 빈 값입니다.
  // GitLab 이슈 등록 상태: issue_state 는 'pending'(아직 안 올림)·'created'·'failed'·'closed'(GitLab 에서 닫힘), issue_tries 는 시도한 횟수,
  // issue_at 은 마지막으로 시도한 때, submitted_at 은 앱이 "다 보냈다"고 알린 때입니다.
  const fcols = db.prepare('PRAGMA table_info(feedback)').all().map((c) => c.name);
  for (const [name, def] of [['issue_iid', 'INTEGER'], ['issue_url', "TEXT NOT NULL DEFAULT ''"], ['issue_state', "TEXT NOT NULL DEFAULT 'pending'"],
    ['issue_error', "TEXT NOT NULL DEFAULT ''"], ['issue_tries', 'INTEGER NOT NULL DEFAULT 0'], ['issue_at', "TEXT NOT NULL DEFAULT ''"], ['submitted_at', "TEXT NOT NULL DEFAULT ''"],
    ['done_at', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!fcols.includes(name)) db.exec(`ALTER TABLE feedback ADD COLUMN ${name} ${def}`);
  }
  if (!db.prepare('PRAGMA table_info(moderation_reports)').all().some((c) => c.name === 'closed_at')) {
    db.exec('ALTER TABLE moderation_reports ADD COLUMN closed_at TEXT');
  }
  db.exec(`UPDATE moderation_reports SET closed_at = updated_at WHERE status IN ('resolved', 'dismissed') AND closed_at IS NULL;
    CREATE INDEX IF NOT EXISTS moderation_reports_closed ON moderation_reports(closed_at) WHERE closed_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS moderation_reports_new ON moderation_reports(created_at) WHERE status = 'new'`);
  const rcols = db.prepare('PRAGMA table_info(rooms)').all().map((c) => c.name);
  // dm_key: 1:1 대화면 "작은 사용자 번호:큰 사용자 번호". 같은 두 사람 사이에는 대화가 하나만 있게 합니다.
  if (!rcols.includes('dm_key')) db.exec('ALTER TABLE rooms ADD COLUMN dm_key TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS rooms_dm ON rooms(dm_key) WHERE dm_key IS NOT NULL');
  // ai_guide: 이 방의 AI 지침. 각자의 AI 에게 참고 데이터로만 넘어가는 글입니다(100,000자 이내). 앱이 방 열쇠로 잠가 올리고,
  // ai_guide_key 가 잠근 열쇠의 번호입니다. 내용을 잠그기 전의 지침(평문)은 남기지 않고 비웁니다.
  if (!rcols.includes('ai_guide')) db.exec("ALTER TABLE rooms ADD COLUMN ai_guide TEXT NOT NULL DEFAULT ''");
  if (!rcols.includes('ai_guide_key')) {
    db.exec('ALTER TABLE rooms ADD COLUMN ai_guide_key INTEGER NOT NULL DEFAULT 0');
    db.exec("UPDATE rooms SET ai_guide = ''");
  }
  migrateRoomLatest(db, rcols);
  // 판정 요청과 질문만 훑는 조회("내 차례", 기한 알림)가 메시지 전체를 읽지 않게 합니다.
  db.exec("CREATE INDEX IF NOT EXISTS messages_requests ON messages(room_id, id) WHERE kind = 'decision_request'");
  db.exec(`CREATE INDEX IF NOT EXISTS messages_requests_by_question ON messages(room_id, json_extract(meta, '$.questionId'), id)
    WHERE kind = 'decision_request' AND deleted = 0`);
  db.exec("CREATE INDEX IF NOT EXISTS messages_questions ON messages(room_id, id) WHERE kind = 'question'");
  db.exec(`CREATE INDEX IF NOT EXISTS messages_questions_by_sender_due ON messages(author_id, NULLIF(json_extract(meta, '$.dueAt'), ''), id DESC)
    WHERE kind = 'question' AND deleted = 0`);
  const ucols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  // must_change: 관리자가 비밀번호를 재설정해서, 다음 로그인 때 새 비밀번호를 정해야 하는 상태
  if (!ucols.includes('key_replacement_proof')) db.exec('ALTER TABLE users ADD COLUMN key_replacement_proof TEXT');
  if (!ucols.includes('must_change')) db.exec('ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0');
  // reset_at·reset_by: 관리자가 비밀번호를 재설정한 시각과 재설정한 관리자. 임시 비밀번호는 reset_at 에서 24시간 뒤 만료됩니다.
  if (!ucols.includes('reset_at')) db.exec('ALTER TABLE users ADD COLUMN reset_at TEXT');
  if (!ucols.includes('reset_by')) db.exec('ALTER TABLE users ADD COLUMN reset_by INTEGER');
  // 프로필: 상태 메시지, 아바타 색(0~5, 비우면 계정 번호로 자동), 프로필 사진(작게 줄인 data URL)과 그 판 번호(0 이면 사진 없음).
  // 이름·직무와 같이 서버가 읽을 수 있는 값입니다(대화 내용과 달리 잠그지 않습니다).
  if (!ucols.includes('status_text')) db.exec("ALTER TABLE users ADD COLUMN status_text TEXT NOT NULL DEFAULT ''");
  if (!ucols.includes('tone')) db.exec('ALTER TABLE users ADD COLUMN tone INTEGER');
  if (!ucols.includes('photo')) db.exec("ALTER TABLE users ADD COLUMN photo TEXT NOT NULL DEFAULT ''");
  if (!ucols.includes('photo_v')) db.exec('ALTER TABLE users ADD COLUMN photo_v INTEGER NOT NULL DEFAULT 0');
  // bot_room: 옛 서비스 봇(PR #9 토큰 봇) 계정이 있던 채널(사람 계정은 NULL). 옛 봇을 없앤 뒤에도 옛 글의 글쓴이를 "옛 서비스 봇"으로
  // 보여 주려고 남겨요(messageOut 의 authorBot). 옛 DB 의 bot_by·bot_token·bot_key_from·bot_kind 열은 SQLite 라 지우지 않고 쓰지 않아요(retireLegacyBots).
  if (!ucols.includes('bot_room')) db.exec('ALTER TABLE users ADD COLUMN bot_room INTEGER');
  // 회사(메일 도메인 하나, server/deploy.md "회사와 가입 확인"): org_admin 1 은 그 도메인의 회사 관리자(회사마다 0~1명), 2 는 서브 관리자(여러 명),
  // approval_by 는 승인 대기 때 누가 승인하는지('app' 앱 관리자, 'org' 회사 관리자나 앱 관리자, 승인이 필요 없었으면 ''),
  // org_admin_candidate 는 회사 관리자가 없던 도메인의 신청자(앱 관리자가 승인하면 그 회사의 관리자가 됨)입니다.
  if (!ucols.includes('org_admin')) db.exec('ALTER TABLE users ADD COLUMN org_admin INTEGER NOT NULL DEFAULT 0');
  if (!ucols.includes('approval_by')) db.exec("ALTER TABLE users ADD COLUMN approval_by TEXT NOT NULL DEFAULT ''");
  if (!ucols.includes('org_admin_candidate')) db.exec('ALTER TABLE users ADD COLUMN org_admin_candidate INTEGER NOT NULL DEFAULT 0');
  // directory_hidden: 0 이 아니면 워크스페이스 구성원 목록·사람 찾기·접속 중 목록에서 숨긴 계정이에요.
  // 1(앱 관리자나 그 회사 관리자가 숨김)과 2(본인이 숨김)를 더한 값이에요(server.js HIDDEN_ADMIN·HIDDEN_SELF).
  // 화면의 사람 목록에서만 빠지고, 로그인·공간·방 구성원·열쇠·이미 있는 대화는 그대로예요.
  if (!ucols.includes('directory_hidden')) db.exec('ALTER TABLE users ADD COLUMN directory_hidden INTEGER NOT NULL DEFAULT 0');
  // org_only: 1 이면 회사 전용 계정이에요. 전체 워크스페이스 구성원이 아니고, 그 회사의 워크스페이스 트리(회사 워크스페이스와 그 아래) 안에서만 써요.
  // 회사 대표가 설정 › 회사에서 '회사 전용 가입'을 켜거나 계정마다 다시 열고 닫아요(server.js setCompanyOnly).
  if (!ucols.includes('org_only')) db.exec('ALTER TABLE users ADD COLUMN org_only INTEGER NOT NULL DEFAULT 0');
  // keys_seq: 열쇠 묶음이 마지막으로 바뀐 순번(설계 H6). 있던 계정은 0, 새 계정은 만들 때 지금 가장 큰 값 + 1(아래 트리거), 재설정 때도 + 1(server.js resetAccountKeys).
  // key_previous: 재설정 증거로 바꾼 사람의 바로 앞 열쇠 묶음({ publicKey, signPublicKey }). 증거 없이 바꾸면 비워요.
  // (배포 전 시험 DB 에 남은 keys_at 칸·트리거·색인은 쓰지 않아요. 트리거와 색인은 지워요.)
  if (!ucols.includes('keys_seq')) db.exec('ALTER TABLE users ADD COLUMN keys_seq INTEGER NOT NULL DEFAULT 0');
  if (!ucols.includes('key_previous')) db.exec('ALTER TABLE users ADD COLUMN key_previous TEXT');
  db.exec('DROP TRIGGER IF EXISTS users_keys_at');
  db.exec('DROP INDEX IF EXISTS users_keys_at');
  db.exec('CREATE TRIGGER IF NOT EXISTS users_keys_seq AFTER INSERT ON users BEGIN UPDATE users SET keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = NEW.id; END');
  db.exec('CREATE INDEX IF NOT EXISTS users_keys_seq ON users(keys_seq)');
  // API 키로 연결한 LLM 기능을 없앴습니다: 회사 공용 LLM 표를 지우고(API 키는 두지 않던 표, 색인도 함께 지워짐),
  // 구성원의 AI 값 중 그 기능의 값('llm', 더 예전 이름 'internal')은 "안 씀"으로 바꿉니다. 여러 번 해도 같습니다.
  db.exec('DROP TABLE IF EXISTS org_llm');
  db.exec("UPDATE members SET ai = 'none' WHERE ai IN ('llm', 'internal')");
  // 이 열이 생기기 전에 재설정된 계정은 지금부터 24시간을 줍니다(시각을 몰라 바로 만료시키지 않음).
  db.prepare('UPDATE users SET reset_at = ? WHERE must_change = 1 AND reset_at IS NULL').run(new Date().toISOString());
  // 감사 기록에 메일을 함께 남깁니다(이름은 겹칠 수 있어, 누구인지 메일로 구분).
  const acols = db.prepare('PRAGMA table_info(audit)').all().map((c) => c.name);
  if (!acols.includes('actor_email')) db.exec("ALTER TABLE audit ADD COLUMN actor_email TEXT NOT NULL DEFAULT ''");
  if (!acols.includes('target_email')) db.exec("ALTER TABLE audit ADD COLUMN target_email TEXT NOT NULL DEFAULT ''");
  migrateSpaces(db, rcols);
  // key_stale: 구성원이 빠진 뒤 아직 새 열쇠로 바꾸지 않은 공간·방
  if (!rcols.includes('key_stale')) db.exec('ALTER TABLE rooms ADD COLUMN key_stale INTEGER NOT NULL DEFAULT 0');
  const scols = db.prepare('PRAGMA table_info(spaces)').all().map((c) => c.name);
  if (!scols.includes('key_stale')) db.exec('ALTER TABLE spaces ADD COLUMN key_stale INTEGER NOT NULL DEFAULT 0');
  // key_version: 지금 열쇠의 번호. 새 열쇠를 올릴 때만 1 씩 오르고 내려가지 않습니다. 남아 있는 줄의 가장 큰 번호로 계산하면,
  // 맨 위 번호를 가진 사람의 줄이 사라졌을 때 번호가 되돌아가 빠진 사람이 아는 예전 열쇠를 다시 쓰게 됩니다.
  if (!rcols.includes('key_version')) db.exec('ALTER TABLE rooms ADD COLUMN key_version INTEGER NOT NULL DEFAULT 0');
  if (!scols.includes('key_version')) db.exec('ALTER TABLE spaces ADD COLUMN key_version INTEGER NOT NULL DEFAULT 0');
  // org: 이 워크스페이스를 가진 회사(메일 도메인). 그 회사의 관리자(회사 관리자·서브 관리자)가 관리하고 지울 수 있습니다.
  // 전에 만든 워크스페이스는 만든 사람의 메일 도메인으로 채웁니다(공개 메일 도메인이면 회사 관리자가 없어 관리하는 사람이 늘지 않음).
  if (!scols.includes('org')) {
    db.exec("ALTER TABLE spaces ADD COLUMN org TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE spaces SET org = COALESCE((SELECT lower(substr(email, instr(email, '@') + 1)) FROM users WHERE users.id = spaces.created_by), '') WHERE is_default = 0");
  }
  // parent_id gives non-default workspaces a tree under the global workspace. Existing spaces stay at the root.
  if (!scols.includes('parent_id')) db.exec('ALTER TABLE spaces ADD COLUMN parent_id INTEGER REFERENCES spaces(id)');
  // ai_guide_by: 지금 AI 지침을 올린 사람. 앱이 잠긴 지침 안에 적힌 올린 사람과 견줍니다.
  if (!rcols.includes('ai_guide_by')) db.exec('ALTER TABLE rooms ADD COLUMN ai_guide_by INTEGER');
  // link: 이 방의 참고 링크(이 방의 일에 참고할 http·https 주소 하나, 종류는 정하지 않음). AI 지침처럼 앱이 방 열쇠로 잠가 올리고,
  // link_key 가 잠근 열쇠의 번호, link_by 가 올린 사람입니다.
  if (!rcols.includes('link')) db.exec("ALTER TABLE rooms ADD COLUMN link TEXT NOT NULL DEFAULT ''");
  if (!rcols.includes('link_key')) db.exec('ALTER TABLE rooms ADD COLUMN link_key INTEGER NOT NULL DEFAULT 0');
  if (!rcols.includes('link_by')) db.exec('ALTER TABLE rooms ADD COLUMN link_by INTEGER');
  // direction: 이 방의 단계별 방향(방 열쇠로 잠긴 값). direction_key 가 잠근 열쇠의 번호, direction_rev 가 판 번호(0 이면 아직 없음),
  // direction_by·direction_at 이 올린 사람과 때입니다. 구성원별 답은 direction_answers 에 둡니다.
  if (!rcols.includes('direction')) db.exec("ALTER TABLE rooms ADD COLUMN direction TEXT NOT NULL DEFAULT ''");
  if (!rcols.includes('direction_key')) db.exec('ALTER TABLE rooms ADD COLUMN direction_key INTEGER NOT NULL DEFAULT 0');
  if (!rcols.includes('direction_rev')) db.exec('ALTER TABLE rooms ADD COLUMN direction_rev INTEGER NOT NULL DEFAULT 0');
  if (!rcols.includes('direction_by')) db.exec('ALTER TABLE rooms ADD COLUMN direction_by INTEGER');
  if (!rcols.includes('direction_at')) db.exec('ALTER TABLE rooms ADD COLUMN direction_at TEXT');
  // 내 진행 방식의 "링크 칸 보이기"(이 판에서 생긴 표에 늦게 더한 열)
  if (!db.prepare('PRAGMA table_info(stage_presets)').all().some((c) => c.name === 'link')) db.exec('ALTER TABLE stage_presets ADD COLUMN link INTEGER NOT NULL DEFAULT 0');
  // question_context: 질문 조사 때 각자의 AI 가 질문 전 방의 최근 글을 참고해도 되는지(방 단위, 기본 꺼짐).
  // 켜고 끄는 사실만 담은 평문 값입니다. 글 내용은 서버로 오지 않습니다.
  if (!rcols.includes('question_context')) db.exec('ALTER TABLE rooms ADD COLUMN question_context INTEGER NOT NULL DEFAULT 0');
  // history_visible: 새 구성원에게 이전 대화를 보일지(방 단위, 기본 켬. docs/e2ee-design.md "이전 대화 보이기와 들어오기 전의 글"). 초대·다시 열기 때의 값이 그 사람의
  // 시작점(members.from_id)에 굳습니다: 켜져 있으면 0(처음 글부터), 꺼져 있으면 그때의 마지막 글 번호. 1:1 대화에는 쓰지 않습니다.
  if (!rcols.includes('history_visible')) db.exec('ALTER TABLE rooms ADD COLUMN history_visible INTEGER NOT NULL DEFAULT 1');
  // bot_chain: 이 방에서 봇끼리 서로 부르기를 받는지. 끄면 봇이 쓴 글의 봇 호출은 서버가 빼요.
  if (!rcols.includes('bot_chain')) db.exec('ALTER TABLE rooms ADD COLUMN bot_chain INTEGER NOT NULL DEFAULT 1');
  if (!rcols.includes('plan_revision')) db.exec('ALTER TABLE rooms ADD COLUMN plan_revision INTEGER NOT NULL DEFAULT 0');
  // 한 번만: 서버 보관으로 바꾸기 전에 "들어온 뒤의 글부터"로 들어와 있던 구성원에게도 이전 대화를 엽니다(1:1 대화 제외. 1:1 의 시작점은 "대화 나가기"가 올린 것).
  // 읽은 자리(last_read_id)와 스레드 바닥(thread_floor)은 그대로 두어 안 읽은 수가 쏟아지지 않습니다. meta 의 표시로 다시 하지 않습니다
  // (그 뒤에 "이전 대화 보이기"를 끈 방에 들어온 사람의 시작점을 건드리지 않게).
  if (!db.prepare("SELECT 1 AS x FROM meta WHERE key = 'history_open_1'").get()) {
    db.exec('BEGIN');
    try {
      const opened = db.prepare("UPDATE members SET from_id = 0 WHERE from_id > 0 AND room_id IN (SELECT id FROM rooms WHERE kind != 'dm')").run().changes;
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('history_open_1', String(opened));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // stages: 방의 진행 단계 목록(JSON, [{ id, label }]). 1:1 대화는 NULL. 이 열이 생기기 전의 방은 예전에 쓰던 5단계를 그 방의 목록으로 넣어
  // 현재 단계(stage)가 그대로 이어지게 합니다. 여러 번 열어도 결과가 같습니다(NULL 인 방만 채움).
  if (!rcols.includes('stages')) db.exec('ALTER TABLE rooms ADD COLUMN stages TEXT');
  db.prepare("UPDATE rooms SET stages = ? WHERE stages IS NULL AND kind != 'dm'").run(JSON.stringify(LEGACY_STAGES));
  // 작업 흐름(docs/flow-design.md): flow 는 이 방에서 작업 흐름을 켰는지(이 열이 생기기 전의 방은 꺼짐), stage_at 은 지금 단계에 들어온 때,
  // stage_seq 는 단계가 바뀔 때마다 오르는 번호(같은 단계에 다시 들어온 것을 구분). 할 일과 "할 일 없음" 표시는 올린 때의 번호를 함께 둡니다.
  if (!rcols.includes('flow')) db.exec('ALTER TABLE rooms ADD COLUMN flow INTEGER NOT NULL DEFAULT 0');
  if (!rcols.includes('stage_at')) db.exec('ALTER TABLE rooms ADD COLUMN stage_at TEXT');
  if (!rcols.includes('stage_seq')) db.exec('ALTER TABLE rooms ADD COLUMN stage_seq INTEGER NOT NULL DEFAULT 0');
  // One assignment per current stage visit. Keep its revision even when a member leaves
  // so rejoining cannot make an old acceptance or nomination valid again.
  db.exec(`
    CREATE TABLE IF NOT EXISTS stage_assignments (
      room_id INTEGER PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      owner_id INTEGER, previous_id INTEGER, next_id INTEGER, by_id INTEGER,
      mode TEXT CHECK(mode IN ('fresh', 'handoff')),
      suggest TEXT
    );
    -- Who led each stage when the room last left it (shown on finished stages). One row per stage.
    CREATE TABLE IF NOT EXISTS stage_past_owners (
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      stage_id TEXT NOT NULL, owner_id INTEGER NOT NULL,
      PRIMARY KEY (room_id, stage_id)
    );
  `);
  // suggest: how the nominator recommends the nominee start ('fresh' | 'handoff'); the nominee still chooses.
  if (!db.prepare('PRAGMA table_info(stage_assignments)').all().some((c) => c.name === 'suggest')) db.exec('ALTER TABLE stage_assignments ADD COLUMN suggest TEXT');
  // Leaving a stage clears its assignment and remembers who led it (or forgets the earlier lead when nobody did).
  db.exec(`
    DROP TRIGGER IF EXISTS reset_stage_assignment;
    CREATE TRIGGER reset_stage_assignment AFTER UPDATE OF stage, kind ON rooms
    WHEN NEW.stage IS NOT OLD.stage OR NEW.kind != OLD.kind BEGIN
      DELETE FROM stage_past_owners WHERE room_id = OLD.id AND stage_id IS OLD.stage;
      INSERT INTO stage_past_owners (room_id, stage_id, owner_id)
        SELECT room_id, OLD.stage, owner_id FROM stage_assignments
        WHERE room_id = OLD.id AND owner_id IS NOT NULL AND OLD.stage IS NOT NULL;
      DELETE FROM stage_assignments WHERE room_id = OLD.id;
    END;
  `);
  for (const [name, event, user, scope] of [
    ['leave', 'DELETE ON members', 'OLD.user_id', 'room_id = OLD.room_id'],
    ['disable', "UPDATE OF status ON users WHEN NEW.status != 'active'", 'OLD.id', '1'],
    ['space', 'DELETE ON space_members', 'OLD.user_id', 'room_id IN (SELECT id FROM rooms WHERE space_id = OLD.space_id)'],
  ]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS clear_stage_assignment_${name} AFTER ${event} BEGIN
      UPDATE stage_assignments SET revision = revision + 1,
        owner_id = NULLIF(owner_id, ${user}),
        mode = CASE WHEN owner_id != ${user} THEN mode END,
        previous_id = CASE WHEN owner_id != ${user} THEN NULLIF(previous_id, ${user}) END,
        next_id = CASE WHEN by_id != ${user} THEN NULLIF(next_id, ${user}) END,
        by_id = CASE WHEN next_id != ${user} THEN NULLIF(by_id, ${user}) END
      WHERE ${scope} AND ${user} IN (owner_id, previous_id, next_id, by_id);
    END`);
    // 채널·워크스페이스를 떠나거나 계정이 멈춘 사람은 끝난 단계의 담당자 기록에서도 지웁니다.
    db.exec(`CREATE TRIGGER IF NOT EXISTS clear_stage_past_owner_${name} AFTER ${event} BEGIN
      DELETE FROM stage_past_owners WHERE owner_id = ${user} AND ${scope};
    END`);
  }
  if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'stage_seq')) db.exec('ALTER TABLE tasks ADD COLUMN stage_seq INTEGER NOT NULL DEFAULT 0');
  // created_by: 할 일을 올린(잠근) 사람. 맡은 사람(owner_id)과 다르면 다른 사람에게 맡긴 할 일입니다(나눠 맡기). 예전 행은 NULL 이고 맡은 사람으로 읽습니다.
  if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'created_by')) db.exec('ALTER TABLE tasks ADD COLUMN created_by INTEGER');
  // revision은 여러 담당자가 같은 할 일을 고칠 때 먼저 저장한 변경을 보존하는 낙관적 잠금 번호입니다.
  if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'revision')) db.exec('ALTER TABLE tasks ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
  // owner_at: 담당이 지금 사람으로 바뀐 때(3a-2). NULL 이면 만든 때(created_at)와 같아요. 담당이 바뀌면 트리거가 그 갱신 시각을 적어요(고치는 길마다 따로 적지 않게).
  // 앱은 [시작] 대기 알림을 "담당이 나로 바뀐 때"마다 한 번 보내고, 남겨 둔 [지시 더하기]를 그 뒤 넘어갔다 돌아온 할 일에 담지 않는 데 써요.
  if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'owner_at')) db.exec('ALTER TABLE tasks ADD COLUMN owner_at TEXT');
  // 시각은 트리거가 그 순간을 직접 적어요(updated_at 을 함께 바꾸지 않는 UPDATE 가 생겨도 옛 시각이 적히지 않게). 꼴은 updateTask 의 now()(ISO, 밀리초, Z)와 같아요.
  // 이름을 새로 지었고(task_owner_at → task_owner_at_v2), 개발·시험 DB 에 옛 정의가 남았거나 정의가 다르면 지우고 다시 만들어요(CREATE … IF NOT EXISTS 는 바꾸지 않음).
  const ownerTrigger = "CREATE TRIGGER task_owner_at_v2 AFTER UPDATE OF owner_id ON tasks WHEN NEW.owner_id IS NOT OLD.owner_id BEGIN UPDATE tasks SET owner_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END";
  db.exec('DROP TRIGGER IF EXISTS task_owner_at');
  if (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'task_owner_at_v2'").get()?.sql !== ownerTrigger) {
    db.exec('DROP TRIGGER IF EXISTS task_owner_at_v2');
    db.exec(ownerTrigger);
  }
  if (!db.prepare('PRAGMA table_info(stage_passes)').all().some((c) => c.name === 'stage_seq')) db.exec('ALTER TABLE stage_passes ADD COLUMN stage_seq INTEGER NOT NULL DEFAULT 0');
  // default_stages: 이 공간에서 새 방을 만들 때 처음 채워지는 진행 단계(JSON). NULL 이면 내장 기본값을 씁니다.
  if (!scols.includes('default_stages')) db.exec('ALTER TABLE spaces ADD COLUMN default_stages TEXT');
  // 예전 공개 방 구조(방 열쇠를 공간 열쇠로 잠금)를 없앱니다. 방 열쇠는 어느 방이든 구성원마다 잠급니다.
  // 예전 공개 방은 비공개(초대받은 사람만)로 바꾸고, 열쇠가 있던 방은 "바꿔야 함"으로 표시합니다: 구성원의 앱이 접속하면 구성원마다 잠근
  // 새 열쇠를 만들고(비공개 방에서 구성원이 빠졌을 때와 같은 길), 그때까지 서버는 옛 열쇠로 잠근 새 글을 받지 않습니다
  // (key_stale 로 거절 → 앱이 새 열쇠로 다시 보냄). 공간 열쇠로 잠긴 지난 번호의 줄은 그때의 글을 읽는 데 쓰도록 그대로 둡니다.
  // 바꾸는 방: 공개 채널이 생기기 전의 DB(meta public_channels_1 이 없음)에서는 모든 공개 방을 한 번, 그 뒤로는 지금 번호의 방 열쇠가
  // 공간 열쇠로 잠긴(room_keys.user_id = 0) 공개 방만. 새 공개 채널(워크스페이스 구성원이 찾아 들어오는 채널)은 열쇠를 구성원마다 잠그므로
  // 서버를 다시 켜도 공개로 남습니다.
  const legacyPublic = !db.prepare("SELECT 1 AS x FROM meta WHERE key = 'public_channels_1'").get();
  db.exec(`UPDATE rooms SET visibility = 'private', key_stale = CASE WHEN key_version > 0 THEN 1 ELSE key_stale END WHERE visibility = 'public'
    AND (${legacyPublic ? 1 : 0} = 1 OR (key_version > 0 AND EXISTS (SELECT 1 FROM room_keys k WHERE k.room_id = rooms.id AND k.version = rooms.key_version AND k.user_id = 0)))`);
  if (legacyPublic) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('public_channels_1', new Date().toISOString());
  hashSessionTokens(db);
  // 기기별 세션(docs/mobile-design.md 3.4): 예전 세션은 Mac 앱의 것으로 봅니다. 기기 목록에서 가리킬 번호(sid)를 채웁니다.
  const sessCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (!sessCols.includes('sid')) db.exec('ALTER TABLE sessions ADD COLUMN sid TEXT');
  if (!sessCols.includes('client')) db.exec("ALTER TABLE sessions ADD COLUMN client TEXT NOT NULL DEFAULT 'mac'");
  if (!sessCols.includes('device')) db.exec("ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT ''");
  if (!sessCols.includes('last_seen')) db.exec('ALTER TABLE sessions ADD COLUMN last_seen TEXT');
  if (!sessCols.includes('label')) db.exec("ALTER TABLE sessions ADD COLUMN label TEXT NOT NULL DEFAULT ''");
  if (!sessCols.includes('install')) db.exec("ALTER TABLE sessions ADD COLUMN install TEXT NOT NULL DEFAULT ''");
  db.exec('UPDATE sessions SET sid = lower(hex(randomblob(12))) WHERE sid IS NULL');
  db.exec('CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)');
  db.exec('CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures(email, ip, at)');
  db.exec('CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)');
  retireLegacyBots(db);
  migrateSvcBots(db);
  // 한 번만: 회사의 '승인 없이 바로 가입'(org_settings.auto_approve)은 한동안 서버가 무시하던 값이라, 그때 남은 1 이 새 서버에서 몰래 켜지지 않게 끕니다.
  // 그 뒤로는 회사 대표가 설정 › 회사에서 다시 고른 값만 씁니다. meta 의 표시로 다시 하지 않습니다.
  // 회사 기본 워크스페이스(home_space: 그 회사 가입자를 모두 자동으로 넣는 회사 워크스페이스)와 회사 전용 가입(company_only: 켜면 그 회사 계정은
  // 전체 워크스페이스에 들어가지 않고 회사 워크스페이스 트리 안에서만 씀).
  const ocols = db.prepare('PRAGMA table_info(org_settings)').all().map((c) => c.name);
  if (!ocols.includes('home_space')) db.exec('ALTER TABLE org_settings ADD COLUMN home_space INTEGER');
  if (!ocols.includes('company_only')) db.exec('ALTER TABLE org_settings ADD COLUMN company_only INTEGER NOT NULL DEFAULT 0');
  if (!db.prepare("SELECT 1 AS x FROM meta WHERE key = 'org_auto_approve_reset_1'").get()) {
    const reset = db.prepare('UPDATE org_settings SET auto_approve = 0 WHERE auto_approve != 0').run().changes;
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('org_auto_approve_reset_1', String(reset));
  }
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));
  // 서버 고유 번호: 처음 열 때 한 번 무작위로 만들고 그대로 둡니다. 앱은 이 번호로 이 Mac 의 자료(대화 사본·내 AI 기록 등)를 나눠,
  // 서버 주소가 바뀌어도(DB 를 새 서버로 옮김) 같은 자료를 씁니다. 운영 DB 사본으로 띄운 시험 서버는 --new-server-id 로 새로 만듭니다.
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('server_id', newServerIdValue());
  return db;
}

// #9에서 봇을 뺀 뒤에도 작성자 이름과 bot_room은 글 표시에 필요해요.
// 배포 전 읽기 전용 검사와 DB 초기화가 같은 조건으로 토큰·구성원·대기열을 보존해요.
export function assertLegacyBotsRetired(db) {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  const hasTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?");
  const remaining = [];
  const check = (label, query) => {
    const { n } = db.prepare(`SELECT count(*) AS n FROM ${query}`).get();
    if (n) remaining.push(`${label} ${n}건`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  };
  if (cols.includes('bot_token')) check('토큰', 'users WHERE bot_token IS NOT NULL'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const bots = 'SELECT id FROM users WHERE bot_room IS NOT NULL';
  if (cols.includes('bot_room') && db.prepare(`${bots} LIMIT 1`).get()) {
    check('미종료 계정', "users WHERE bot_room IS NOT NULL AND status NOT IN ('disabled', 'deleted')"); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    for (const [table, label] of [['members', '채널 구성원'], ['room_keys', '방 열쇠'], ['key_requests', '열쇠 요청']]) { // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
      if (hasTable.get(table)) check(label, `${table} WHERE user_id IN (${bots})`);
    }
  }
  for (const [table, label] of [['bot_events', '대기 사건'], ['bot_wakes', '깨운 글 기록']]) { // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (hasTable.get(table)) check(label, table);
  }
  if (remaining.length) throw new Error(`옛 서비스 봇(#9) 데이터가 남아 있어요 (${remaining.join(', ')}). 이전 버전에서 요청 처리를 마치고 봇을 채널에서 뺀 뒤 다시 배포해 주세요. 잔여 기록 확인과 v2 전환 절차는 server/deploy.md의 ‘옛 서비스 봇 전환’을 참고하세요.`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
}

function retireLegacyBots(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('users_bot_token', 'bot_events', 'bot_wakes') LIMIT 1").get()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // 비어 있음을 확인한 표만 같은 쓰기 트랜잭션에서 지워요.
    assertLegacyBotsRetired(db);
    db.exec('DROP INDEX IF EXISTS users_bot_token');
    db.exec('DROP TABLE IF EXISTS bot_events');
    db.exec('DROP TABLE IF EXISTS bot_wakes');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// 서비스 봇 v2(서비스 봇 설계안 2.1절): 봇은 계정(users 줄)이 아니라 사람에게 딸린 줄이에요. 봇 글은 주인 Mac 이 주인 계정으로 잠가 올리고
// 서버가 확인한 표지(meta.svcBot)로 봇 이름을 보여요. 시각 칸(…_at)은 모두 밀리초 정수예요.
//   svc_bots        봇 하나. 이름·핸들·주인·상태·누가 부를 수 있나만 평문이고, 목적·지시·플랫폼·폴더는 주인 열쇠로 잠근 sealed(키 svcbot:<번호>)예요.
//                   핸들은 서버 안에서 하나(지운 봇의 핸들은 다시 쓰게 둠), 이름은 주인의 봇 사이에서 하나(name_key 는 겹침 확인용 정규화 값).
//   svc_bot_places  어느 채널·다이렉트 메시지에 두었는지. 방마다 사람당 1개(부분 유일 색인 svc_bot_places_one).
//   svc_bot_inbox   주인 Mac 이 받아 갈 요청 대기열. 본문은 주인 공개 열쇠로 봉한 sealed_payload 뿐이고(멘션은 비어 있음: Mac 이 그 글을 직접 읽음),
//                   Mac 이 받아 확인(ack)하면 줄을 지워요. 받지 못하면 expires_at(24시간)에 expired 로 바꾸고 7일 뒤 지워요.
//   svc_bot_runs    실행 한 번. 상태·시각·사용량만 평문이에요(카드의 "기다리는 중", 사용량 합계).
//   svc_bot_audit   감사 기록(무엇·누가·어느 방, 본문 없음). 90일.
//   svc_bot_triggers 트리거(예약·웹훅·멘션). 예약 시각(schedule, next_at)·동작·상태·결과 올릴 방만 평문이고, 지시문은 주인 열쇠로 잠근 sealed(키 svctrig:<번호>)예요.
//   svc_bot_hooks   웹훅 받기 주소(id = 임의 32바이트, 주소도 비밀번호처럼). 서명 비밀값은 서버 보관 열쇠로 잠근 secret_enc(server/src/svcSeal.js)예요.
//   svc_hook_seen   받은 전달 번호·본문 지문(서버 열쇠의 HMAC 이라 원문을 알 수 없음) 24시간: 같은 전달을 두 번 받지 않게.
// 처음 열 때 한 트랜잭션에서 만들고, 여러 번 열어도 결과가 같아요.
export function migrateSvcBots(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      handle TEXT NOT NULL,
      photo TEXT NOT NULL DEFAULT '',
      photo_v INTEGER NOT NULL DEFAULT 0,
      host_device TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'on',
      who_can_ask TEXT NOT NULL DEFAULT 'me',
      ask_list TEXT NOT NULL DEFAULT '[]',
      sealed TEXT NOT NULL DEFAULT '',
      rev INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    )`);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS svc_bots_handle ON svc_bots(handle) WHERE deleted_at IS NULL');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS svc_bots_name ON svc_bots(owner_id, name_key) WHERE deleted_at IS NULL');
    db.exec('CREATE INDEX IF NOT EXISTS svc_bots_owner ON svc_bots(owner_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_places (
      bot_id INTEGER NOT NULL REFERENCES svc_bots(id),
      room_id INTEGER NOT NULL REFERENCES rooms(id),
      owner_id INTEGER NOT NULL,
      placed_by INTEGER NOT NULL,
      placed_at INTEGER NOT NULL,
      PRIMARY KEY (bot_id, room_id)
    )`);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS svc_bot_places_one ON svc_bot_places(room_id, owner_id)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_places_room ON svc_bot_places(room_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_inbox (
      id TEXT PRIMARY KEY,
      bot_id INTEGER NOT NULL REFERENCES svc_bots(id),
      owner_id INTEGER NOT NULL,
      trigger_id INTEGER,
      kind TEXT NOT NULL,
      source TEXT NOT NULL,
      room_id INTEGER,
      message_id INTEGER,
      asker_id INTEGER,
      sealed_payload TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL,
      lease_until INTEGER,
      lease_device TEXT,
      tries INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ended_at INTEGER
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_inbox_bot ON svc_bot_inbox(bot_id, state)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_inbox_owner ON svc_bot_inbox(owner_id, state)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id INTEGER NOT NULL REFERENCES svc_bots(id),
      owner_id INTEGER NOT NULL,
      inbox_id TEXT,
      trigger_id INTEGER,
      kind TEXT NOT NULL,
      room_id INTEGER,
      asker_id INTEGER,
      card_message_id INTEGER,
      state TEXT NOT NULL,
      error TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT '',
      usage TEXT NOT NULL DEFAULT '{}',
      sealed_summary TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      ended_at INTEGER
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_runs_bot ON svc_bot_runs(bot_id, id)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_runs_room ON svc_bot_runs(room_id, state)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_runs_inbox ON svc_bot_runs(inbox_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id INTEGER NOT NULL,
      owner_id INTEGER NOT NULL,
      at INTEGER NOT NULL,
      actor_id INTEGER,
      action TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      ext_id TEXT NOT NULL DEFAULT '',
      room_id INTEGER,
      detail TEXT NOT NULL DEFAULT ''
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_audit_bot ON svc_bot_audit(bot_id, id)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_audit_at ON svc_bot_audit(at)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_triggers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id INTEGER NOT NULL REFERENCES svc_bots(id),
      owner_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      action TEXT NOT NULL DEFAULT 'ai',
      state TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'self',
      schedule TEXT NOT NULL DEFAULT '',
      missed TEXT NOT NULL DEFAULT 'once',
      next_at INTEGER,
      last_at INTEGER,
      target_room INTEGER,
      sealed TEXT NOT NULL DEFAULT '',
      rev INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_triggers_bot ON svc_bot_triggers(bot_id)');
    db.exec("CREATE INDEX IF NOT EXISTS svc_bot_triggers_due ON svc_bot_triggers(next_at) WHERE kind = 'schedule' AND state = 'on'");
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_hooks (
      id TEXT PRIMARY KEY,
      trigger_id INTEGER NOT NULL UNIQUE REFERENCES svc_bot_triggers(id),
      bot_id INTEGER NOT NULL,
      owner_id INTEGER NOT NULL,
      preset TEXT NOT NULL,
      secret_enc TEXT NOT NULL,
      filter TEXT NOT NULL DEFAULT '{}',
      last_at INTEGER,
      rotated_at INTEGER,
      created_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS svc_hook_seen (
      hook_id TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (hook_id, key)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_hook_seen_at ON svc_hook_seen(at)');
    // 외부 연결 바탕(서비스 봇 설계안 2.1·4.3·4.4·6.2.1, 9절 PR 8). 공급자(GitHub·GitLab·Jira·Slack)는 svcConnect.js 에 꽂는 모듈이에요.
    //   svc_connections    사람(scope user) 또는 서버(scope server: GitHub 앱)의 연결. 비밀값은 서버 보관 열쇠로 잠근 secret_enc(AAD svcconn:<번호>)
    //   svc_bot_connectors 봇마다 켠 연결(봇 × 공급자 하나). 봇의 Slack 앱 토큰 같은 봇 몫 비밀값은 secret_enc(AAD svcbotconn:<봇>:<공급자>)
    //   ext_identities     외부 사람 → ohabout 사람(결정 22: GitHub·GitLab 은 로그인, Slack·Jira·메일은 확인된 같은 메일, Jira 는 손으로도)
    //   svc_bot_ext_posts  서버가 외부에 쓴 글 번호 7일(그 글의 이벤트는 트리거가 아님, 고리 막기 2)
    //   svc_ext_asks       목록 밖 사람의 요청·고리 한도에서 멈춘 요청: 주인 확인([이번만 실행]·[늘 허용]·[무시]) 전까지 대기열에 넣지 않고 봉한 채 둬요(24시간 + 7일)
    //   svc_ext_hits       같은 스레드에서 같은 봇이 실행한 시각(고리 한도 10분 3번·하루 20번, 결정 29). 하루 뒤 지워요
    db.exec(`CREATE TABLE IF NOT EXISTS svc_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      owner_id INTEGER,
      provider TEXT NOT NULL,
      base_url TEXT NOT NULL DEFAULT '',
      ext_account TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'ok',
      last_error TEXT NOT NULL DEFAULT '',
      last_error_at INTEGER,
      secret_enc TEXT NOT NULL DEFAULT '',
      expires_at INTEGER,
      last_event_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_connections_owner ON svc_connections(owner_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_connectors (
      bot_id INTEGER NOT NULL REFERENCES svc_bots(id),
      provider TEXT NOT NULL,
      connection_id INTEGER,
      owner_id INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'on',
      ext_app TEXT NOT NULL DEFAULT '',
      scopes TEXT NOT NULL DEFAULT '[]',
      secret_enc TEXT NOT NULL DEFAULT '',
      token_expires_at INTEGER,
      last_event_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (bot_id, provider)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_connectors_conn ON svc_bot_connectors(connection_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS ext_identities (
      provider TEXT NOT NULL,
      ext_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      how TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      verified_at INTEGER NOT NULL,
      PRIMARY KEY (provider, ext_id)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS ext_identities_user ON ext_identities(user_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_bot_ext_posts (
      provider TEXT NOT NULL,
      ext_post_id TEXT NOT NULL,
      bot_id INTEGER NOT NULL,
      run_id INTEGER,
      at INTEGER NOT NULL,
      PRIMARY KEY (provider, ext_post_id)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_ext_posts_at ON svc_bot_ext_posts(at)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_ext_asks (
      id TEXT PRIMARY KEY,
      bot_id INTEGER NOT NULL,
      owner_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      reason TEXT NOT NULL,
      connection_id INTEGER,
      trigger_id INTEGER,
      ext_user TEXT NOT NULL DEFAULT '{}',
      ext_ref TEXT NOT NULL DEFAULT '{}',
      asker_id INTEGER,
      depth INTEGER NOT NULL DEFAULT 0,
      sealed_payload TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ended_at INTEGER
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_ext_asks_owner ON svc_ext_asks(owner_id, state)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_ext_hits (
      bot_id INTEGER NOT NULL,
      thread TEXT NOT NULL,
      at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_ext_hits_thread ON svc_ext_hits(bot_id, thread, at)');
    // GitHub 앱 연결(PR 9, connectors/github.js). 앱 자체(번호·슬러그·개인 키·웹훅 비밀값)는 svc_connections(scope server) 의 잠근 값이에요.
    //   svc_gh_installs    앱 설치 × 그 설치를 쓸 수 있다고 GitHub 로그인으로 확인한 ohabout 사람(user_id, 0 은 아직 아무도 확인 안 함).
    //                      repos 는 그 사람이 그 설치에서 닿는 저장소 [{ name, private }] — 그 사람의 봇만 이 저장소를 고름
    //   svc_gh_requests    조직 소유자 승인을 기다리는 설치 요청(설치 화면에서 "요청"으로 끝난 것). 승인되면 installation 웹훅의 requester 로 그 사람에게 이어요
    //   svc_gh_states      브라우저 왕복(앱 만들기·설치·계정 잇기)의 state 한 번 쓰기, 1시간
    //   svc_gh_deliveries  받은 전달 번호·본문 지문 24시간(중복 거르기) + 관리자 화면 "최근 전달 20개"(이벤트·결과 코드만, 본문 없음)
    //   svc_gh_pr_state    PR 마다 CI·리뷰·병합 가능 상태(기다리는 까닭, 병합 충돌은 없음 → 있음으로 바뀔 때만 이벤트)
    //   svc_gh_calls       부르기로 시작한 실행의 "기다려요" 답 글(Mac 이 꺼져 있으면 달고, 시작·끝·만료에 고쳐 써요)
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_installs (
      connection_id INTEGER NOT NULL,
      installation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0,
      account TEXT NOT NULL DEFAULT '',
      account_type TEXT NOT NULL DEFAULT '',
      account_id TEXT NOT NULL DEFAULT '',
      repo_selection TEXT NOT NULL DEFAULT '',
      repos TEXT NOT NULL DEFAULT '[]',
      suspended INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (connection_id, installation_id, user_id)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_gh_installs_user ON svc_gh_installs(user_id)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      ext_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_states (
      state TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      bot_id INTEGER,
      data TEXT NOT NULL DEFAULT '{}',
      expires_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_deliveries (
      delivery TEXT PRIMARY KEY,
      connection_id INTEGER NOT NULL,
      body_hash TEXT NOT NULL,
      event TEXT NOT NULL DEFAULT '',
      status INTEGER NOT NULL,
      result TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_gh_deliveries_hash ON svc_gh_deliveries(body_hash)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_gh_deliveries_at ON svc_gh_deliveries(connection_id, at)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_pr_state (
      connection_id INTEGER NOT NULL,
      repo TEXT NOT NULL,
      number INTEGER NOT NULL,
      installation_id INTEGER,
      title TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      head_sha TEXT NOT NULL DEFAULT '',
      head_ref TEXT NOT NULL DEFAULT '',
      base_ref TEXT NOT NULL DEFAULT '',
      private INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL DEFAULT 'open',
      mergeable INTEGER,
      ci TEXT NOT NULL DEFAULT '',
      ci_at INTEGER,
      review TEXT NOT NULL DEFAULT '',
      review_at INTEGER,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (connection_id, repo, number)
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_calls (
      run_id INTEGER PRIMARY KEY,
      bot_id INTEGER NOT NULL,
      connection_id INTEGER NOT NULL,
      installation_id INTEGER,
      repo TEXT NOT NULL,
      number INTEGER NOT NULL,
      wait_comment_id INTEGER,
      state TEXT NOT NULL DEFAULT 'queued',
      created_at INTEGER NOT NULL
    )`);
    // GitLab·Jira 연결(PR 10, connectors/gitlab.js·jira.js). 연결 자체(주소·토큰·웹훅 비밀값)는 svc_connections(scope user) 의 잠근 값이에요.
    // GitLab MR 의 CI·리뷰·병합 가능 상태는 svc_gh_pr_state 를 같이 써요(연결 번호가 달라 겹치지 않음, repo = 프로젝트 경로, number = MR iid).
    //   svc_ext_deliveries  받은 전달 번호(X-Gitlab-Event-UUID·X-Atlassian-Webhook-Identifier)·본문 지문 24시간(중복 거르기) + 최근 전달(이벤트·결과 코드만, 본문 없음)
    //   svc_ext_hooks       서버가 공급자 API 로 만든 웹훅(GitLab 프로젝트마다·Jira 사이트에 하나): 만든 번호·상태(ok · manual: 권한이 없어 손으로 만들 것 · failed)
    //   svc_ext_calls       부르기로 시작한 실행의 "기다려요" 답 글(Mac 이 꺼져 있으면 달고, 시작·끝·만료에 고쳐 써요). target 은 답할 곳(평문 번호들)
    db.exec(`CREATE TABLE IF NOT EXISTS svc_ext_deliveries (
      provider TEXT NOT NULL,
      delivery TEXT NOT NULL,
      connection_id INTEGER NOT NULL,
      body_hash TEXT NOT NULL,
      event TEXT NOT NULL DEFAULT '',
      status INTEGER NOT NULL,
      result TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL,
      PRIMARY KEY (provider, delivery)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_ext_deliveries_hash ON svc_ext_deliveries(provider, body_hash)');
    db.exec('CREATE INDEX IF NOT EXISTS svc_ext_deliveries_at ON svc_ext_deliveries(connection_id, at)');
    db.exec(`CREATE TABLE IF NOT EXISTS svc_ext_hooks (
      provider TEXT NOT NULL,
      connection_id INTEGER NOT NULL,
      scope TEXT NOT NULL,
      ext_id TEXT NOT NULL DEFAULT '',
      hook_id TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'ok',
      error TEXT NOT NULL DEFAULT '',
      last_event_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (provider, connection_id, scope)
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS svc_ext_calls (
      run_id INTEGER PRIMARY KEY,
      provider TEXT NOT NULL,
      bot_id INTEGER NOT NULL,
      connection_id INTEGER NOT NULL,
      target TEXT NOT NULL DEFAULT '{}',
      wait_post TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'queued',
      created_at INTEGER NOT NULL
    )`);
    // Slack 연결(PR 11, connectors/slack.js). 워크스페이스 구성 토큰은 svc_connections(scope user) 의, 봇 앱(서명 비밀값·봇 토큰)은 svc_bot_connectors 의 잠근 값이에요.
    // 받은 event_id 중복 거르기는 svc_ext_deliveries, 부르기 "기다려요"·실패 표시·[다시 이어 하기]는 svc_ext_calls 를 같이 써요(provider 'slack').
    //   svc_slack_states   브라우저 왕복(봇 앱 설치 7일·계정 잇기 1시간)의 state 한 번 쓰기
    //   svc_slack_threads  봇이 부름을 받았거나 답한 스레드(24시간 안이면 멘션 없이 이어 말하기로 불러요)
    db.exec(`CREATE TABLE IF NOT EXISTS svc_slack_states (
      state TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      bot_id INTEGER,
      connection_id INTEGER,
      data TEXT NOT NULL DEFAULT '{}',
      expires_at INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS svc_slack_threads (
      bot_id INTEGER NOT NULL,
      channel TEXT NOT NULL,
      thread_ts TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (bot_id, channel, thread_ts)
    )`);
    // Google 연결(PR 12, connectors/google.js). 토큰은 주인 Mac 키체인에만 있고 서버에는 없어요. 연결(svc_connections scope user, provider google)마다
    // 어느 Mac 이 이었는지·테스트 모드·받은 범위·OAuth 클라이언트 앞부분(화면 표시용)만 둬요(서비스 봇의 내 계정 연결 줄).
    db.exec(`CREATE TABLE IF NOT EXISTS svc_google_macs (
      connection_id INTEGER PRIMARY KEY,
      device TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      testing INTEGER NOT NULL DEFAULT 0,
      scopes TEXT NOT NULL DEFAULT '[]',
      client_hint TEXT NOT NULL DEFAULT '',
      login_at INTEGER NOT NULL
    )`);
    // 1단계 표에 미뤄 둔 칸(PR 8): 봇의 외부 허용 목록·목록 밖 요청 처리, 트리거의 연결·원본에도 답·고른 이벤트, 대기열·실행의 답할 곳·권한 상한·봇 사슬 깊이
    const addCols = (table, cols) => {
      const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
      for (const [name, def] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
    };
    addCols('svc_bots', [['ext_ask_list', "TEXT NOT NULL DEFAULT '[]'"], ['ext_unknown', "TEXT NOT NULL DEFAULT 'note'"]]);
    addCols('svc_bot_triggers', [['connector_id', 'INTEGER'], ['reply_source', 'INTEGER NOT NULL DEFAULT 0'], ['events', "TEXT NOT NULL DEFAULT '{}'"]]);
    addCols('svc_bot_inbox', [['ext_ref', "TEXT NOT NULL DEFAULT ''"], ['ext_asker', "TEXT NOT NULL DEFAULT ''"], ['cap', "TEXT NOT NULL DEFAULT ''"], ['depth', 'INTEGER NOT NULL DEFAULT 0']]);
    addCols('svc_bot_runs', [['source', "TEXT NOT NULL DEFAULT ''"], ['ext_ref', "TEXT NOT NULL DEFAULT ''"], ['ext_reply', "TEXT NOT NULL DEFAULT ''"], ['ext_reply_error', "TEXT NOT NULL DEFAULT ''"], ['depth', 'INTEGER NOT NULL DEFAULT 0']]);
    // PR 13: 실행에 주인이 단 표시(둘러보기 제안 s<번호> = asked·dismissed, 기억 정리 reverted). 내용은 없어요.
    addCols('svc_bot_runs', [['marks', "TEXT NOT NULL DEFAULT '{}'"]]);
    db.exec("CREATE INDEX IF NOT EXISTS svc_bot_triggers_auto_due ON svc_bot_triggers(next_at) WHERE kind IN ('lookaround', 'upkeep') AND state = 'on'");
    // 서버 보안 검토(2026-12-03) 고침
    //   svc_bot_inbox.lease_token  받을 때마다 새로 만드는 임대 토큰(세대). 연장·끝·돌려놓기·실행 고치기·원본 답은 이 값이어야 해요(svcBots.js leased·runLease)
    addCols('svc_bot_inbox', [['lease_token', 'TEXT']]);
    //   svc_bot_ext_posts.connection_id·post_id  우리 글은 연결마다 기억(열쇠 ext_post_id = `<연결>:<글 번호>`), post_id 는 봇→봇 깊이를 이어받을 때 찾는 글 번호
    addCols('svc_bot_ext_posts', [['connection_id', 'INTEGER'], ['post_id', "TEXT NOT NULL DEFAULT ''"]]);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_ext_posts_post ON svc_bot_ext_posts(provider, post_id)');
    //   svc_ext_guides  목록 밖 사람에게 공개 안내 답을 보낸 때(봇 × 스레드 × 외부 사람마다 24시간에 한 번)
    db.exec(`CREATE TABLE IF NOT EXISTS svc_ext_guides (
      bot_id INTEGER NOT NULL,
      thread TEXT NOT NULL,
      ext_user TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (bot_id, thread, ext_user)
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS svc_ext_asks_bot ON svc_ext_asks(bot_id, state)');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const newServerIdValue = () => randomBytes(16).toString('base64url');
/** 서버 고유 번호를 새로 만듭니다(node src/server.js --new-server-id). 새 번호를 돌려줍니다. */
export function resetServerId(db) {
  const id = newServerIdValue();
  db.prepare("INSERT INTO meta (key, value) VALUES ('server_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(id);
  return id;
}

// 탈퇴 시 남아 있던 열쇠 줄의 범위, 받는 사람, 암호문과 서명을 DB 외부 키로 묶습니다.
export function historicalGrantProof(secret, serverId, kind, grant, signer) {
  const fields = ['ohabout/account-deletion/grant/v1', serverId, kind,
    kind === 'space' ? grant.space_id : grant.room_id, grant.user_id, grant.version, grant.created_by,
    grant.wrapped, grant.sig, grant.prev, grant.proof, grant.space_key_version ?? null, signer.public_key, signer.sign_public_key];
  return createHmac('sha256', secret).update(JSON.stringify(fields)).digest('hex');
}

// 복원 시에도 같은 규칙으로 처리하는 저장소 작업입니다. 호출자가 본인 확인·인계 검사와 기기 종료를 다룹니다.
// 남은 글과 열쇠의 외래 키를 위해 익명 참조 행과 공개 열쇠는 보존합니다. 로그인용 값과 잠긴 개인 열쇠는 지웁니다.
export function eraseAccountData(db, userId, at, grantProofKey) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = db.prepare("SELECT email, public_key, sign_public_key FROM users WHERE id = ? AND status != 'deleted'").get(userId);
    if (!user) {
      db.exec('COMMIT');
      return false;
    }
    const serverId = db.prepare("SELECT value FROM meta WHERE key = 'server_id'").get()?.value;
    if (!grantProofKey || !serverId) throw new Error('탈퇴 전 열쇠를 확인할 서버 키가 필요해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    for (const kind of ['space', 'room']) {
      const scope = kind + '_id';
      const rows = db.prepare(`SELECT * FROM ${kind}_keys WHERE created_by = ?1 AND user_id != ?1`).all(userId);
      const seal = db.prepare(`UPDATE ${kind}_keys SET history_proof = ? WHERE ${scope} = ? AND version = ? AND user_id = ?`);
      for (const grant of rows) {
        seal.run(historicalGrantProof(grantProofKey, serverId, kind, grant, user), grant[scope], grant.version, grant.user_id);
      }
    }
    const authored = 'SELECT id FROM messages WHERE author_id = ?1';
    const uploads = `uploaded_by = ?1 OR message_id IN (${authored})`;
    const settings = [
      `INSERT OR IGNORE INTO account_deletion_files SELECT 'room', room_id, id FROM files WHERE ${uploads}`,
      `INSERT OR IGNORE INTO account_deletion_files SELECT 'feedback', f.feedback_id, f.id FROM feedback_files f
        JOIN feedback b ON b.id = f.feedback_id WHERE b.user_id = ?1`,
      `INSERT OR IGNORE INTO account_deletion_feedback_exports SELECT id, issue_url FROM feedback
        WHERE user_id = ?1 AND issue_url != ''`,
      `DELETE FROM files WHERE ${uploads}`,
      'DELETE FROM feedback WHERE user_id = ?1',
      'DELETE FROM moderation_reports WHERE reporter_id = ?1',
      'DELETE FROM user_blocks WHERE user_id = ?1 OR target_id = ?1',
      'UPDATE moderation_reports SET resolved_by = NULL WHERE resolved_by = ?1',
      'DELETE FROM sessions WHERE user_id = ?1',
      'DELETE FROM user_prefs WHERE user_id = ?1',
      'DELETE FROM user_settings WHERE user_id = ?1',
      'DELETE FROM personal_bots WHERE user_id = ?1',
      'DELETE FROM user_sealed WHERE user_id = ?1',
      'DELETE FROM memos WHERE user_id = ?1',
      'DELETE FROM room_workspaces WHERE user_id = ?1',
      // 채팅방 봇: 지운 사람이 잠근 문구는 지우고(봇 지침·링크처럼), 만든·고친 사람 표시만 비워요. 이미 올라간 봇 글은 방에 그대로 남아요.
      'DELETE FROM room_bot_items WHERE sealed_by = ?1',
      'UPDATE room_bot_items SET created_by = NULL WHERE created_by = ?1',
      'UPDATE room_bot_items SET updated_by = NULL WHERE updated_by = ?1',
      'UPDATE room_bots SET updated_by = NULL WHERE updated_by = ?1',
      'DELETE FROM bot_calls WHERE owner_id = ?1 OR caller_id = ?1',
      // 서비스 봇(서비스 봇 설계안 2.1절): 지운 사람의 봇과 배치·대기열·실행·감사 기록·트리거·받기 주소를 모두 지워요(서버가 먼저 방마다 안내 줄을 남김. 여기는 빠진 것이 없게 한 번 더).
      // 남의 봇을 부른 요청은 봉한 본문째 지우고, 실행·감사 기록의 부른 사람·행위자 표시만 비워요.
      'DELETE FROM svc_bot_places WHERE owner_id = ?1',
      'DELETE FROM svc_bot_inbox WHERE owner_id = ?1 OR asker_id = ?1',
      'DELETE FROM svc_bot_runs WHERE owner_id = ?1',
      'DELETE FROM svc_bot_audit WHERE owner_id = ?1',
      'DELETE FROM svc_hook_seen WHERE hook_id IN (SELECT id FROM svc_bot_hooks WHERE owner_id = ?1)',
      'DELETE FROM svc_bot_hooks WHERE owner_id = ?1',
      'DELETE FROM svc_bot_triggers WHERE owner_id = ?1',
      // GitLab·Jira 연결(PR 10, 내 연결을 지우기 전에): 내 연결의 웹훅 기록·전달 기록·MR 상태·부르기 기다림 글(공급자 쪽 웹훅은 연결을 끊을 때 지워요)
      "DELETE FROM svc_ext_hooks WHERE connection_id IN (SELECT id FROM svc_connections WHERE owner_id = ?1 AND scope = 'user')",
      "DELETE FROM svc_ext_deliveries WHERE connection_id IN (SELECT id FROM svc_connections WHERE owner_id = ?1 AND scope = 'user')",
      "DELETE FROM svc_gh_pr_state WHERE connection_id IN (SELECT id FROM svc_connections WHERE owner_id = ?1 AND scope = 'user')",
      'DELETE FROM svc_ext_calls WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      // Google 연결(PR 12, 내 연결을 지우기 전에): 어느 Mac 이 이었는지 기록(토큰은 Mac 키체인에만 있어요)
      "DELETE FROM svc_google_macs WHERE connection_id IN (SELECT id FROM svc_connections WHERE owner_id = ?1 AND scope = 'user')",
      // 외부 연결(PR 8): 내 연결·봇 연결(잠근 비밀값째)·외부 계정 잇기·목록 밖 요청·고리 기록
      'DELETE FROM svc_bot_connectors WHERE owner_id = ?1',
      "DELETE FROM svc_connections WHERE owner_id = ?1 AND scope = 'user'",
      'UPDATE svc_connections SET owner_id = NULL WHERE owner_id = ?1', // 서버 연결(GitHub 앱)은 만든 관리자가 떠나도 남아요
      'DELETE FROM ext_identities WHERE user_id = ?1',
      'DELETE FROM svc_ext_asks WHERE owner_id = ?1 OR asker_id = ?1',
      'DELETE FROM svc_ext_hits WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      'DELETE FROM svc_ext_guides WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      'DELETE FROM svc_bot_ext_posts WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      // GitHub 앱 연결(PR 9): 내가 설치·확인한 설치 기록·승인 대기 요청·브라우저 왕복·부르기 기다림 글(GitHub 쪽 설치는 GitHub 에서 지워요)
      'DELETE FROM svc_gh_installs WHERE user_id = ?1',
      'DELETE FROM svc_gh_requests WHERE user_id = ?1',
      'DELETE FROM svc_gh_states WHERE user_id = ?1',
      'DELETE FROM svc_gh_calls WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      // Slack 연결(PR 11): 브라우저 왕복·봇이 있는 스레드(봇 앱은 봇을 지울 때 Slack 에서 지워요)
      'DELETE FROM svc_slack_states WHERE user_id = ?1',
      'DELETE FROM svc_slack_threads WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      'DELETE FROM svc_bots WHERE owner_id = ?1',
      'UPDATE svc_bot_runs SET asker_id = NULL WHERE asker_id = ?1',
      'UPDATE svc_bot_audit SET actor_id = NULL WHERE actor_id = ?1',
      'DELETE FROM previous_author_lookups WHERE user_id = ?1',
      'DELETE FROM stage_presets WHERE user_id = ?1',
      'DELETE FROM user_lookups WHERE user_id = ?1 OR target_id = ?1',
      'DELETE FROM key_trust WHERE user_id = ?1',
      'DELETE FROM key_pins WHERE user_id = ?1',
      'DELETE FROM signup_default_grants WHERE user_id = ?1',
      'DELETE FROM key_requests WHERE user_id = ?1',
      'DELETE FROM space_keys WHERE user_id = ?1',
      'DELETE FROM room_keys WHERE user_id = ?1',
      'DELETE FROM room_prefs WHERE user_id = ?1',
      'DELETE FROM message_client_receipts WHERE user_id = ?1',
      'DELETE FROM task_wait_receipts WHERE user_id = ?1',
      'DELETE FROM plan_approve_receipts WHERE user_id = ?1',
      `DELETE FROM reactions WHERE user_id = ?1 OR message_id IN (${authored})`,
      `DELETE FROM poll_votes WHERE user_id = ?1 OR message_id IN (${authored})`,
      // 게임: 내가 연 게임은 지우고(수·참가자·비밀은 함께), 남이 연 게임에서는 내 비밀과 모집 중 자리를 지웁니다.
      `DELETE FROM games WHERE message_id IN (${authored})`,
      'DELETE FROM game_secrets WHERE user_id = ?1',
      // 심판으로 맡은 일 기록(판정 한도에 세던 줄)도 그 사람 것이라 지워요.
      'DELETE FROM game_judge_runs WHERE user_id = ?1',
      "DELETE FROM game_players WHERE user_id = ?1 AND game_id IN (SELECT message_id FROM games WHERE status = 'open')",
      `DELETE FROM pins WHERE pinned_by = ?1 OR message_id IN (${authored})`,
      `DELETE FROM receipts WHERE user_id = ?1 OR message_id IN (${authored})`,
      'DELETE FROM thread_reads WHERE user_id = ?1',
      'DELETE FROM artifacts WHERE updated_by = ?1',
      'DELETE FROM stage_passes WHERE user_id = ?1',
      'DELETE FROM direction_answers WHERE user_id = ?1',
      'DELETE FROM tasks WHERE COALESCE(created_by, owner_id) = ?1',
      `DELETE FROM decision_answer_snapshots WHERE author_id = ?1 OR message_id IN (${authored})`,
      `UPDATE decisions SET body = '', key_version = 0 WHERE decided_by = ?1`,
      "UPDATE rooms SET ai_guide = '', ai_guide_key = 0, ai_guide_by = NULL WHERE ai_guide_by = ?1",
      "UPDATE rooms SET link = '', link_key = 0, link_by = NULL WHERE link_by = ?1",
      "UPDATE rooms SET direction = '', direction_key = 0, direction_by = NULL, direction_at = NULL WHERE direction_by = ?1",
      `UPDATE rooms SET key_stale = CASE WHEN key_version > 0 THEN 1 ELSE key_stale END, plan_revision = plan_revision + 1
        WHERE id IN (SELECT room_id FROM members WHERE user_id = ?1)`,
      'UPDATE spaces SET key_stale = 1 WHERE key_version > 0 AND id IN (SELECT space_id FROM space_members WHERE user_id = ?1)',
      'DELETE FROM members WHERE user_id = ?1',
      'DELETE FROM space_members WHERE user_id = ?1',
      'UPDATE org_settings SET updated_by = NULL WHERE updated_by = ?1',
      'UPDATE users SET reset_by = NULL WHERE reset_by = ?1',
    ];
    for (const sql of settings) db.prepare(sql).run(userId);
    db.prepare(`UPDATE moderation_reports SET target_user_id = NULL, room_id = NULL, message_id = NULL, body_rev = NULL,
      excerpt = '', note = '', resolution_note = '', version = version + 1, updated_at = ?2 WHERE target_user_id = ?1`).run(userId, at);

    db.prepare(`INSERT OR IGNORE INTO decisions (room_id, request_id, body, key_version, outcome, decided_by, created_at)
      SELECT room_id, id, '', 0, 'closed', ?1, ?2 FROM messages
      WHERE kind = 'decision_request' AND deleted = 0 AND (author_id = ?1 OR target_user_id = ?1)`).run(userId, at);
    db.prepare(`UPDATE messages SET deleted = 1, body = '', author_role = NULL, target_user_id = NULL,
      meta = CASE WHEN kind IN ('decision_request', 'decision') AND json_type(meta, '$.questionId') = 'integer'
        THEN json_object('questionId', json_extract(meta, '$.questionId')) ELSE '{}' END,
      edited_at = ?2, body_rev = body_rev + 1 WHERE author_id = ?1`).run(userId, at);
    db.prepare('UPDATE messages SET target_user_id = NULL WHERE target_user_id = ?').run(userId);
    db.prepare(`UPDATE tasks SET status = 'dropped', question_id = NULL, updated_at = ?2, revision = revision + 1
      WHERE owner_id = ?1 AND status IN ('todo', 'doing', 'waiting')`).run(userId, at);
    db.prepare('DELETE FROM room_invite_links WHERE issued_by = ?1 OR accepted_by = ?1 OR email = ?2').run(userId, user.email);
    db.prepare('DELETE FROM known_logins WHERE email = ?').run(user.email);
    db.prepare('DELETE FROM login_failures WHERE email = ?').run(user.email);
    const emailKey = 'sha256:' + createHash('sha256').update(user.email).digest('hex');
    db.prepare('DELETE FROM signup_codes WHERE email_key = ?').run(emailKey);
    db.prepare('DELETE FROM signup_code_log WHERE email_key = ?').run(emailKey);
    // hangul-ok-start: 계정을 지울 때 남기는 저장 이름(데이터). 옛 앱도 읽으니 한국어로 두고, 화면은 앱이 보는 사람의 언어로 그림
    db.prepare(`UPDATE audit SET actor_name = '삭제된 계정', actor_email = '',
      detail = replace(replace(detail, ?2, ''), ?3, '') WHERE actor_id = ?1 OR actor_email = ?2`).run(userId, user.email, emailKey);
    db.prepare(`UPDATE audit SET target_name = '삭제된 계정', target_email = '',
      detail = replace(replace(detail, ?2, ''), ?3, '') WHERE target_id = ?1 OR target_email = ?2`).run(userId, user.email, emailKey);
    db.prepare("UPDATE audit SET detail = '' WHERE actor_id IS NULL AND target_id IS NULL AND detail IN (?, ?)").run(user.email, emailKey);
    db.prepare(`UPDATE users SET email = '#deleted:' || id, name = '삭제된 계정', title = '', status_text = '', key_replacement_proof = NULL, key_previous = NULL,
      tone = NULL, photo = '', photo_v = 0, login_hash = '', kdf_salt = '', kdf_n = 0, enc_private_key = '',
      enc_sign_key = '', status = 'deleted', is_admin = 0, must_change = 0, reset_at = NULL, reset_by = NULL,
      org_admin = 0, approval_by = '', org_admin_candidate = 0, directory_hidden = 0, org_only = 0 WHERE id = ?`).run(userId);
    // hangul-ok-end
    db.exec('COMMIT');
    return true;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {} // SQLite에서 먼저 되돌린 경우에도 원래 오류를 돌려줍니다.
    throw error;
  }
}

export function drainAccountDeletionFiles(db, fileRoot, feedbackRoot) {
  const files = db.prepare('SELECT kind, scope_id, file_id FROM account_deletion_files').all();
  const done = db.prepare('DELETE FROM account_deletion_files WHERE kind = ? AND scope_id = ? AND file_id = ?');
  let removed = 0;
  for (const { kind, scope_id: scopeId, file_id: fileId } of files) {
    if (!Number.isSafeInteger(scopeId) || scopeId <= 0 || !/^[A-Za-z0-9_-]{1,100}$/.test(fileId)) continue;
    const dir = join(kind === 'room' ? fileRoot : feedbackRoot, String(scopeId));
    try {
      const parent = lstatSync(dir, { throwIfNoEntry: false });
      if (parent && !parent.isDirectory()) continue; // 링크와 디렉터리가 아닌 대상은 따라가지 않습니다.
      if (parent) rmSync(join(dir, fileId), { force: true });
    } catch {
      continue;
    }
    done.run(kind, scopeId, fileId);
    removed += 1;
  }
  return { removed, pending: files.length - removed };
}

// 예전 DB 의 원문 세션 토큰을 한 번만 SHA-256 값으로 바꿉니다. 지금 로그인해 있는 사람은 그대로 로그인 상태로 남습니다
// (앱이 가진 원문 토큰을 서버가 같은 방식으로 바꿔 찾기 때문). 여러 번 열어도 결과가 같고, 중간에 실패하면 아무것도 바꾸지 않습니다.
function hashSessionTokens(db) {
  const raw = db.prepare("SELECT token FROM sessions WHERE token NOT LIKE 'sha256:%'").all();
  if (!raw.length) return;
  const update = db.prepare('UPDATE sessions SET token = ? WHERE token = ?');
  db.exec('BEGIN');
  try {
    for (const { token } of raw) update.run(sessionKey(token), token);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// 서명 열쇠와 건넨 사람의 서명을 넣기 전의 모양(계정에 서명 열쇠가 없고, 잠긴 열쇠에 서명이 없음)은 새 모양으로 다시 만듭니다.
// 그때의 계정과 열쇠는 새 앱이 받아들이지 않으므로, 한 줄이라도 남아 있으면 열지 않습니다(조용히 못 쓰는 계정·열쇠가 남지 않게).
function dropUnsignedKeys(db, path) {
  const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const old = [['users', 'sign_public_key'], ['space_keys', 'sig'], ['room_keys', 'sig'], ['key_requests', 'review']]
    .filter(([table, column]) => { const c = cols(table); return c.length && !c.includes(column); }).map(([table]) => table);
  if (!old.length) return;
  for (const table of old) {
    if (table !== 'key_requests' && db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n) {
      throw new Error(`서명 열쇠를 넣기 전에 만든 계정이나 열쇠가 남아 있는 DB예요. 새 앱은 서명이 없는 열쇠를 받아들이지 않아요. 새 DB 경로를 쓰거나 파일을 옮겨 두세요: ${path}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    }
  }
  db.exec('PRAGMA foreign_keys = OFF');
  for (const table of old) db.exec(`DROP TABLE ${table}`);
  db.exec('PRAGMA foreign_keys = ON');
}

// 내용을 잠그기 전(종단간 암호화 2단계 전)의 모양으로 만들어진 표는 새 모양으로 다시 만듭니다.
// 그때의 글·판정·산출물·첨부는 평문이라 그대로 둘 수 없으므로, 한 줄이라도 남아 있으면 열지 않습니다(평문이 조용히 남지 않게).
function dropPlainContent(db, path) {
  const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const old = [['messages', (c) => !c.includes('key_version')], ['decisions', (c) => c.includes('title')], ['artifacts', (c) => c.includes('title')], ['files', (c) => c.includes('name')]]
    .filter(([table, isOld]) => { const c = cols(table); return c.length && isOld(c); }).map(([table]) => table);
  if (!old.length) return;
  for (const table of old) {
    if (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n) {
      throw new Error(`종단간 암호화로 내용을 잠그기 전에 쓴 글·판정·산출물·첨부가 남아 있는 DB예요. 평문을 그대로 둘 수 없어요. 새 DB 경로를 쓰거나 파일을 옮겨 두세요: ${path}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    }
  }
  // 글을 가리키는 표(반응·고정·스레드 읽음·받았다는 확인)도 함께 다시 만듭니다. 글이 없으니 이 표들도 비어 있습니다.
  db.exec('PRAGMA foreign_keys = OFF');
  for (const table of [...new Set([...old, ...(old.includes('messages') ? ['reactions', 'pins', 'thread_reads', 'decisions', 'files', 'receipts'] : [])])]) db.exec(`DROP TABLE IF EXISTS ${table}`);
  db.exec('PRAGMA foreign_keys = ON');
}

export const DEFAULT_SPACE_NAME = '전체 워크스페이스'; // hangul-ok: 저장하는 기본 워크스페이스 이름·설명(데이터). 앱이 isDefault 로 보는 사람의 언어로 그림

// 팀 공간: 공간이 없던 DB 를 열면 "전체 공간"을 만들고 기존 사용자와 방(1:1 대화 포함)을 모두 그 안으로 옮깁니다.
// 여러 번 열어도 결과가 같습니다(빠진 것만 채움). 중간에 실패하면 아무것도 바꾸지 않습니다.
// 방 목록(GET /api/rooms)의 activeAt 을 보는 사람마다 하위 질의로 찾지 않게, 방마다 "방 본문의 안내 줄이 아닌 마지막 글"을 적어 둬요(설계 H4a).
//   latest_id: 그 글 번호(없으면 0), latest_at·latest_author·latest_kind: 그 글의 시각·글쓴이·종류,
//   latest_qid: 판정 요청·판정이면 걸린 질문 번호(meta.questionId, 없거나 meta 가 JSON 이 아니면 0), 그 밖의 종류는 0.
// 글은 넣을 때만 이 값을 바꿔요(트리거). 고치기·지우기 표시(deleted)·계정 지우기는 이 값과 관계없는 칸만 바꾸고(지금 식도 deleted·body 를 보지 않음),
// questionId 는 글을 넣을 때 정해져 그 뒤로 바뀌지 않아요(server.js 의 setMeta 는 다른 키만 바꾸거나 같은 meta 를 펼쳐 다시 써요).
// 글을 물리로 지우는 곳은 방 지우기(방째 사라짐)뿐이에요. 보는 사람마다 다른 조건(차단·들어오기 전 질문에 걸린 판정)은 ROOMS_SQL 이 예외 길로 따로 봐요.
// 칸 이름이 active_* 가 아닌 것은 ROOMS_SQL 이 r.* 뒤에 계산해 싣는 active_at 과 겹치지 않게 하려는 것이에요.
// 주의: 나중에 rooms·messages 표를 새로 만들어 옮기는 이전 코드(CREATE TABLE 새 표 → INSERT … SELECT → DROP → RENAME)를 넣으면,
//   messages 를 지울 때 트리거 rooms_latest_on_message 도 함께 사라지고 rooms 를 옮길 때 latest_* 칸을 빠뜨리기 쉬워요.
//   그 이전 코드는 옮긴 뒤 트리거를 다시 만들고(migrateRoomLatest 를 다시 부르면 만들어져요) latest_* 를 다시 채워야 해요
//   (meta 의 rooms_active_1 줄을 지우고 migrateRoomLatest 를 부르면 다시 채워요). 그러지 않으면 방 목록 순서가 조용히 틀려져요.
const LATEST_QID_SQL = (a) => `CASE WHEN ${a}.kind IN ('decision_request', 'decision') AND json_valid(${a}.meta) THEN COALESCE(json_extract(${a}.meta, '$.questionId'), 0) ELSE 0 END`;
function migrateRoomLatest(db, rcols) {
  for (const [name, type] of [['latest_at', 'TEXT'], ['latest_id', 'INTEGER NOT NULL DEFAULT 0'], ['latest_author', 'INTEGER'], ['latest_kind', 'TEXT'], ['latest_qid', 'INTEGER NOT NULL DEFAULT 0']]) {
    if (!rcols.includes(name)) db.exec(`ALTER TABLE rooms ADD COLUMN ${name} ${type}`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS rooms_latest_on_message AFTER INSERT ON messages
    WHEN NEW.thread_id IS NULL AND NEW.kind != 'system'
    BEGIN
      UPDATE rooms SET latest_at = NEW.created_at, latest_id = NEW.id, latest_author = NEW.author_id, latest_kind = NEW.kind, latest_qid = ${LATEST_QID_SQL('NEW')}
      WHERE id = NEW.room_id AND latest_id < NEW.id;
    END`);
  // 방 목록의 바깥 반복을 내 구성원 줄로 돌려요(지금은 rooms_space 로 내 공간의 모든 방을 훑음).
  db.exec('CREATE INDEX IF NOT EXISTS members_user ON members(user_id, room_id)');
  // 방 구성원 쪽 받기(GET /api/rooms/:id/members, 설계 H5): joined_at, user_id 순서로 커서 자리부터 읽어요.
  db.exec('CREATE INDEX IF NOT EXISTS members_room_joined ON members(room_id, joined_at, user_id)');
  // 한 번만: 이미 있는 글로 채워요. meta 의 표시로 다시 하지 않아요(그 뒤의 글은 트리거가 받음).
  if (!db.prepare("SELECT 1 AS x FROM meta WHERE key = 'rooms_active_1'").get()) {
    db.exec('BEGIN');
    try {
      const filled = db.prepare(`UPDATE rooms SET (latest_at, latest_id, latest_author, latest_kind, latest_qid) =
          (SELECT x.created_at, x.id, x.author_id, x.kind, ${LATEST_QID_SQL('x')}
           FROM messages x WHERE x.room_id = rooms.id AND x.thread_id IS NULL AND x.kind != 'system' ORDER BY x.id DESC LIMIT 1)
        WHERE EXISTS (SELECT 1 FROM messages x WHERE x.room_id = rooms.id AND x.thread_id IS NULL AND x.kind != 'system')`).run().changes;
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('rooms_active_1', String(filled));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

function migrateSpaces(db, roomCols) {
  db.exec('BEGIN');
  try {
    // space_id: 방이 속한 공간. 방은 공간 하나에만 속합니다.
    if (!roomCols.includes('space_id')) db.exec('ALTER TABLE rooms ADD COLUMN space_id INTEGER REFERENCES spaces(id)');
    let def = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get();
    if (!def) {
      const t = new Date().toISOString();
      const id = db.prepare('INSERT INTO spaces (name, description, is_default, created_by, created_at) VALUES (?, ?, 1, NULL, ?)').run(DEFAULT_SPACE_NAME, '가입한 사람 모두가 함께 쓰는 워크스페이스예요.', t).lastInsertRowid; // hangul-ok: 저장하는 기본 워크스페이스 이름·설명(데이터). 앱이 isDefault 로 보는 사람의 언어로 그림
      def = { id: Number(id) };
    }
    // 화면 이름이 '전체 워크스페이스'로 바뀌었습니다. 예전 이름·설명 그대로인 것만 새 말로 고칩니다(여러 번 열어도 같음).
    db.prepare("UPDATE spaces SET name = ? WHERE id = ? AND name = '전체 공간'").run(DEFAULT_SPACE_NAME, def.id); // hangul-ok: 저장하는 기본 워크스페이스 이름·설명(데이터). 앱이 isDefault 로 보는 사람의 언어로 그림
    db.prepare("UPDATE spaces SET description = '가입한 사람 모두가 함께 쓰는 워크스페이스예요.' WHERE id = ? AND description = '가입한 사람 모두가 함께 쓰는 공간이에요.'").run(def.id); // hangul-ok: 저장하는 기본 워크스페이스 이름·설명(데이터). 앱이 isDefault 로 보는 사람의 언어로 그림
    db.prepare('UPDATE rooms SET space_id = ? WHERE space_id IS NULL').run(def.id);
    // 회사 전용 계정(org_only)은 전체 워크스페이스에 넣지 않아요(열 때마다 다시 넣으면 제한이 풀려요).
    db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, is_admin, joined_at) SELECT ?, id, 0, created_at FROM users WHERE org_only = 0').run(def.id);
    db.exec('CREATE INDEX IF NOT EXISTS rooms_space ON rooms(space_id)');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const now = () => new Date().toISOString();
