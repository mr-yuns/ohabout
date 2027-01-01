// 방 서버 저장소: node:sqlite 하나로 계정·방·메시지·결정을 보관합니다.
import { GAME_TABLES_SQL, migrateGameTables } from './games.js';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LEGACY_STAGES, parseStages } from './stages.js';
import { eraseLeftoversOf } from './accountLeftovers.js';
import { SITE_COUNTS_SQL } from './siteCounts.js';
import { nameKey, newAlias } from './aliasNames.mjs';

// 새 계정의 이름·직함·이메일을 처음에 비공개로 둘지. 늘 비공개예요.
// 시험 전용 환경 값 OHABOUT_TEST_PUBLIC_PROFILES=1(ci/test-tmpdir.mjs 가 넣음)이 있을 때만 공개로 시작해요: 가입한 이름을 다른 사람이 본다고 보는 시험이 많아서예요.
// 운영에서는 쓰지 않아요. 실제로 켜는 서버(server.js 의 configFromEnv 와 시작 코드)는 privateProfiles 를 늘 true 로 넘겨 이 값을 보지 않아요.
export const privateProfilesByDefault = () => process.env.OHABOUT_TEST_PUBLIC_PROFILES !== '1';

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
//   room_open_keys          공개 채널만, 열쇠 번호마다 하나: 채널 열쇠를 워크스페이스 열쇠(space_key_version)로 잠근 줄. 들어온 사람이 아무도 없이도 엽니다.
//   room_open_says          공개 채널의 줄에 대해 한 사람이 번호마다 한 번 하는 말: 'bad'(안 열려요. 그 번호를 채우지 못함) · 'fix'(내 열쇠와 달라 바꿨어요). 한 사람이 되풀이해 망가뜨리거나 바꾸지 못하게.
//                           room_keys 의 0 줄로 두지 않는 까닭: 서버를 켤 때 0 줄이 있는 공개 방을 비공개로 바꿉니다(아래 "예전 공개 방 구조". 옛 서버로 되돌려도 같음).
//                           since_space_version 은 이 번호를 처음 잠근 워크스페이스 열쇠(다시 잠가도 그대로), signer_key 는 올린 때의 서명 열쇠, bad 는 열리지 않는다고 알려온 줄
//   invite_passes           초대 링크마다, 종류(채널·워크스페이스)마다 하나(version 은 링크를 만들 때의 열쇠 번호): 만든 사람의 앱이 서명한 초대(pass)와 함께 있던 구성원의 지문 목록(known). 링크의 비밀값은 서버가 모릅니다.
//   invite_keys             초대 링크의 잠근 값으로 잠근 열쇠(번호마다). 들어온 사람이 아무도 없이도 엽니다. 링크를 쓰거나 회수하거나 만든 사람이 빠지면 바로 지웁니다(트리거 invite_*).
//   invite_uses             링크로 들어온 사람마다 하나: 그 초대와 그 사람이 썼다는 서명. 구성원의 앱이 확인해 자기 서명으로 건네면 confirmed 가 1 이 됩니다(확인해 준 사람이 곧 나가도 다른 앱이 스스로 확인하게 한동안 둠).
//   key_requests            열쇠를 아직 받지 못한 사람(kind 는 'space' 나 'room'). 열쇠를 가진 구성원의 앱이 보고 건네줍니다.
//                           review 는 "사람의 확인이 필요함" 표시입니다(화면 안내용. 건넬지는 앱과 사람이 정합니다).
//   key_restores            열쇠 묶음이 새것으로 바뀐 사람마다 하나: 어떻게 바뀐 것인지(이메일로 확인됨·본인인지 모름·일부만 열림)와 전에 열쇠를 가지고 있던 곳, 일부만 열렸으면 닫힌 곳(keyRestore.js)
//   ended_sessions          끝난 로그인의 까닭(비밀번호를 바꿈, 기기를 로그아웃시킴 등). 그 로그인 값을 가진 기기가 다시 물으면 알려 주고, 30일 뒤 지웁니다(기기를 내보냄·계정 삭제는 누구의 것인지 지우고 해시·까닭·때만 1년).
//                           user_id 는 먼저 끝난 로그인의 까닭도 계정 삭제·사용 중지로 올려 쓰는 데와 본인의 기기 목록에 쓰고, 계정을 지우면 비웁니다(null).
//                           sid~last_seen 은 비밀번호가 바뀌었거나 만료돼 끝난 기기만(기기 목록의 "로그아웃됨" 줄), wiped_at 은 그 기기가 남은 글을 지웠다고 알려 온 때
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

// 신고. reporter_id 가 비어 있으면 처리 전에 신고한 사람이 계정을 삭제한 것(eraseAccountData)
const reportsTable = (name) => `CREATE TABLE IF NOT EXISTS ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL,
  reporter_id INTEGER REFERENCES users(id),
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
);`;
const REPORT_INDEXES = `CREATE INDEX IF NOT EXISTS moderation_reports_reporter ON moderation_reports(reporter_id, id DESC);
CREATE INDEX IF NOT EXISTS moderation_reports_target ON moderation_reports(target_user_id);`;
// 공개 채널의 줄. 방을 지우면 함께 지워져야 해요(ON DELETE CASCADE): 이 표를 모르는 앞 판의 서버로 되돌려도 방을 지울 수 있게.
const openKeysTable = (name) => `CREATE TABLE IF NOT EXISTS ${name} (
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  space_key_version INTEGER NOT NULL,
  since_space_version INTEGER NOT NULL,
  wrapped TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  signer_key TEXT NOT NULL,
  sig TEXT NOT NULL,
  prev INTEGER NOT NULL DEFAULT 0,
  proof TEXT NOT NULL DEFAULT '',
  bad INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, version)
);`;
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
  profile_v INTEGER NOT NULL DEFAULT 0,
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
CREATE INDEX IF NOT EXISTS room_invite_links_open ON room_invite_links(issued_by) WHERE accepted_at IS NULL AND revoked_at IS NULL;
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
  held TEXT,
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
  held TEXT,
  unopened_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, version, user_id)
);
CREATE INDEX IF NOT EXISTS room_keys_user ON room_keys(user_id);
${openKeysTable('room_open_keys')}
CREATE TABLE IF NOT EXISTS room_open_says (
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  how TEXT NOT NULL,
  PRIMARY KEY (room_id, version, user_id)
);
CREATE TABLE IF NOT EXISTS invite_passes (
  link_id INTEGER NOT NULL REFERENCES room_invite_links(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  pass TEXT NOT NULL,
  known TEXT NOT NULL,
  PRIMARY KEY (link_id, kind)
);
CREATE INDEX IF NOT EXISTS invite_passes_target ON invite_passes(kind, target_id);
CREATE TABLE IF NOT EXISTS invite_keys (
  link_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  wrapped TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  sig TEXT NOT NULL,
  prev INTEGER NOT NULL DEFAULT 0,
  proof TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (link_id, kind, version),
  FOREIGN KEY (link_id, kind) REFERENCES invite_passes(link_id, kind) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS invite_uses (
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  upto INTEGER NOT NULL,
  pass TEXT NOT NULL,
  use TEXT NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind, target_id, user_id)
);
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
CREATE TABLE IF NOT EXISTS key_restores (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  how TEXT NOT NULL,
  public_key TEXT NOT NULL,
  sign_public_key TEXT NOT NULL,
  targets TEXT NOT NULL,
  before TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  proof TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ended_sessions (
  token TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  at TEXT NOT NULL,
  user_id INTEGER,
  sid TEXT,
  client TEXT,
  device TEXT,
  label TEXT,
  install TEXT,
  created_at TEXT,
  last_seen TEXT,
  wiped_at TEXT
);
CREATE INDEX IF NOT EXISTS ended_sessions_at ON ended_sessions(at);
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
${reportsTable('moderation_reports')}
${REPORT_INDEXES}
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
/* 북마크(bookmarks.js): 메시지 번호와 때(at: 서버 시계 ms)만. off 1 은 뺐다는 표시(오래 꺼져 있던 기기가 되살리지 못하게 최근 5,000개까지 둠). 글이 없어져도 줄은 남아 목록에 "읽을 수 없는 메시지"로 보임. */
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id INTEGER NOT NULL REFERENCES users(id),
  room_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  off INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, room_id, message_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS org_settings (
  domain TEXT PRIMARY KEY,
  auto_approve INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id)
);
`;

/**
 * 없어진 단계를 가리켜 어느 단계에도 보이지 않던 할 일(예전 서버에서 단계를 지울 때 남은 것)을 지금 있는 단계로 옮겨요: 끝나지 않은 것은 지금 단계
 * (자유 논의면 떠난 단계)로, 끝난 것은 바로 앞 단계로. 이제는 단계를 지울 때 함께 옮기므로(server.js PATCH) 한 번 옮기면 더 생기지 않아요. → 옮긴 수
 */
export function settleStrayTasks(db) {
  const rows = db.prepare('SELECT DISTINCT t.room_id AS roomId, t.stage_id AS stageId, r.stage, r.stage_left AS left, r.stages, r.stage_seq AS seq FROM tasks t JOIN rooms r ON r.id = t.room_id').all();
  const top = db.prepare('SELECT COALESCE(MAX(sort), 0) AS n FROM tasks WHERE room_id = ? AND stage_id = ?');
  const open = db.prepare("UPDATE tasks SET stage_id = ?, sort = sort + ?, stage_seq = ? WHERE room_id = ? AND stage_id = ? AND status IN ('todo', 'doing', 'waiting')");
  const rest = db.prepare('UPDATE tasks SET stage_id = ?, sort = sort + ? WHERE room_id = ? AND stage_id = ?');
  let moved = 0;
  for (const x of rows) {
    const stages = parseStages(x.stages) || LEGACY_STAGES;
    const at = (id) => stages.findIndex((s) => s.id === id);
    if (!stages.length || at(x.stageId) >= 0) continue;
    const now = at(x.stage) >= 0 ? at(x.stage) : Math.max(0, at(x.left));
    const [here, prev] = [stages[now].id, stages[Math.max(0, now - 1)].id];
    moved += open.run(here, top.get(x.roomId, here).n, x.seq || 0, x.roomId, x.stageId).changes;
    moved += rest.run(prev, top.get(x.roomId, prev).n, x.roomId, x.stageId).changes;
  }
  return moved;
}

// audit.org: 그 일을 적을 때의 회사(메일 도메인). 회사 관리자는 이 값이 자기 회사인 기록만 봐요(GET /api/org/audit).
// NULL 은 아직 정하지 않은 줄(이 열이 생기기 전이나, 되돌린 옛 서버가 적음), ''은 회사가 없거나 알 수 없거나 지운 줄이에요. 이 서버는 늘 값을 적어요.
// 켤 때마다 NULL 인 줄만 한 트랜잭션으로 채워요: 가운데서 끊기면 한 줄도 채워지지 않은 채라 다음에 켤 때 다시 하고, 비워 둔 줄은 되살리지 않아요.
// 관련 워크스페이스의 회사 → 그때 적어 둔 대상의 메일 → 적어 둔 회사 순으로 봐요. 대상의 메일이 없는 아주 옛 줄은 지금 회사로 짐작하지 않고 비워 둬요.
// 쓰는 사람이 없는 도메인도 비워요(혼자 쓰던 도메인은 탈퇴한 그 사람을 가리켜요, eraseAccountData 와 같은 규칙).
function fillAuditOrg(db) {
  if (!db.prepare('SELECT 1 FROM audit WHERE org IS NULL LIMIT 1').get()) return;
  const mailOrg = (col) => `CASE WHEN instr(${col}, '@') > 0 THEN lower(substr(${col}, instr(${col}, '@') + 1)) ELSE '' END`;
  db.exec('BEGIN IMMEDIATE');
  try {
    const org = `CASE
      WHEN space_id IS NOT NULL THEN COALESCE((SELECT org FROM spaces WHERE spaces.id = audit.space_id), '')
      WHEN target_email != '' THEN ${mailOrg('target_email')}
      WHEN action IN ('org.auto_approve_on', 'org.auto_approve_off', 'org.company_only_on', 'org.company_only_off', 'org.tool_market_set', 'org.tool_market_drop', 'org.admin_grant', 'org.admin_revoke',
        'org.sub_grant', 'org.sub_revoke', 'org.scope_close', 'org.scope_open', 'org.directory_hide', 'org.directory_show') THEN lower(detail)
      WHEN action = 'signup.org_auto' THEN ${mailOrg('actor_email')}
      ELSE '' END`;
    db.exec(`CREATE TEMP TABLE audit_orgs (org TEXT PRIMARY KEY);
      INSERT INTO temp.audit_orgs SELECT DISTINCT ${mailOrg('email')} FROM users WHERE status != 'deleted'`);
    db.exec(`UPDATE audit SET org = COALESCE((SELECT org FROM temp.audit_orgs WHERE org = ${org}), '') WHERE org IS NULL`);
    db.exec('DROP TABLE temp.audit_orgs');
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {} // SQLite 가 먼저 되돌렸으면 원래 오류를 돌려줘요
    throw error;
  }
}

/** privateProfiles: 공개 여부가 아직 없는 계정을 비공개로 둘지(migrateProfilePrivacy) */
export function openDb(path, { privateProfiles = privateProfilesByDefault() } = {}) {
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
  if (!db.prepare('PRAGMA foreign_key_list(room_open_keys)').all().some((key) => key.table === 'rooms' && key.on_delete === 'CASCADE')) {
    // 방을 지울 때 함께 지워지지 않던 모양: 외래 키는 고칠 수 없어 표를 새로 만들어 옮겨요
    const columns = 'room_id, version, space_key_version, since_space_version, wrapped, created_by, signer_key, sig, prev, proof, bad, created_at';
    db.exec(`BEGIN; DROP TABLE IF EXISTS room_open_keys_next; ${openKeysTable('room_open_keys_next')}
      INSERT INTO room_open_keys_next (${columns}) SELECT ${columns} FROM room_open_keys; DROP TABLE room_open_keys; ALTER TABLE room_open_keys_next RENAME TO room_open_keys; COMMIT;`);
  }
  db.exec(GAME_TABLES_SQL); // 대화방 게임 표(games.js). 옛 DB 에도 CREATE IF NOT EXISTS 로 더해져요.
  migrateGameTables(db); // 게임 표에 나중에 더한 열(cancel_reason)
  db.exec(SITE_COUNTS_SQL); // 공식 사이트의 날짜별 방문·다운로드 수(siteCounts.js)
  for (const table of ['space_keys', 'room_keys']) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === 'history_proof')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN history_proof TEXT`);
    }
    // held: 그 줄의 주인(user_id)이 자기 줄에 올린 "이 번호의 열쇠를 안다"는 확인값(app/core/e2ee.mjs 의 holdProof). 서버는 확인하지 못하고 그대로 전해요
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === 'held')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN held TEXT`);
    }
  }
  // done_at: 가입 증명을 다 받아서 거둔 때(revoked_at 과 같음. 폐기한 것이면 비어 있음). 이 칸이 없던 서버가 거둔 것은, 거둔 때에 함께 생긴 열쇠 줄이 있으면 다 받은 것이에요
  // (옛 판으로 되돌렸다 다시 올려도 이어지게 켤 때마다 봐요).
  if (!db.prepare('PRAGMA table_info(signup_default_grants)').all().some((column) => column.name === 'done_at')) db.exec('ALTER TABLE signup_default_grants ADD COLUMN done_at TEXT');
  db.exec(`UPDATE signup_default_grants SET done_at = revoked_at WHERE done_at IS NULL AND revoked_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM space_keys k WHERE k.user_id = signup_default_grants.user_id AND k.created_at = signup_default_grants.revoked_at)`);
  // unopened_at: 받은 사람의 앱이 이 줄을 아직 받아들이지 않았다고 알린 때(열면 지움). 이메일로 확인하지 않은 채 비밀번호가 바뀐 사람이 만든 줄일 때만 그 사람에게 알려요(server.js noteUnopened).
  // own: 초대 링크로 들어온 사람이 스스로 잠근 줄. 구성원이 서명한 줄로 바꾼 뒤에도 본인에게는 이것을 줍니다(구성원이 건넨 값이 못 쓰는 것이어도 열리던 채널이 잠기지 않게).
  for (const table of ['space_keys', 'room_keys']) if (!db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === 'own')) db.exec(`ALTER TABLE ${table} ADD COLUMN own TEXT`);
  if (!db.prepare('PRAGMA table_info(room_keys)').all().some((column) => column.name === 'unopened_at')) db.exec('ALTER TABLE room_keys ADD COLUMN unopened_at TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS room_keys_unopened ON room_keys(created_by) WHERE unopened_at IS NOT NULL');
  // token_hash2: 앱이 만든 초대 링크(token_hash 는 비밀값에서 뽑은 토큰의 해시)의 글자 자체의 해시. 그 링크를 모르는 옛 앱이 글자를 그대로 보낼 때 찾아요.
  if (!db.prepare('PRAGMA table_info(room_invite_links)').all().some((column) => column.name === 'token_hash2')) db.exec('ALTER TABLE room_invite_links ADD COLUMN token_hash2 TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS room_invite_links_token2 ON room_invite_links(token_hash2) WHERE token_hash2 IS NOT NULL');
  // 기존 폰은 OS가 표시하는 일반 푸시를 유지합니다. 새 네이티브 복호화 기기만 1.
  const pushColumns = db.prepare('PRAGMA table_info(push_devices)').all().map((column) => column.name);
  if (!pushColumns.includes('preview_version')) db.exec('ALTER TABLE push_devices ADD COLUMN preview_version INTEGER NOT NULL DEFAULT 0');
  // 알림 문구의 언어(언어 팩 코드). 비어 있으면(옛 폰) 한국어.
  if (!pushColumns.includes('lang')) db.exec('ALTER TABLE push_devices ADD COLUMN lang TEXT');
  // 서비스 봇 화면이 있는 판의 폰인지(서비스 봇 알림을 이런 폰에만 보냄). 옛 폰은 0.
  if (!pushColumns.includes('svc_bots')) db.exec('ALTER TABLE push_devices ADD COLUMN svc_bots INTEGER NOT NULL DEFAULT 0');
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
  db.exec('CREATE INDEX IF NOT EXISTS messages_room_author ON messages(room_id, author_id)'); // 나간 사람이 이 방에 글을 썼는지(server.js peopleOf)
  db.exec(`CREATE INDEX IF NOT EXISTS messages_question_activity ON messages(room_id, (${QUESTION_LINK_SQL}), author_id, id)
    WHERE deleted = 0 AND (${QUESTION_LINK_SQL}) IS NOT NULL`);
  // 방 목록의 스레드 안 읽은 수(#18): 방의 댓글만 번호 순으로 훑고(원글은 건너뜀), 어떤 사람이 그 스레드에 지우지 않은 댓글을 달았는지 바로 찾습니다.
  db.exec('CREATE INDEX IF NOT EXISTS messages_replies ON messages(room_id, id) WHERE thread_id IS NOT NULL');
  db.exec('CREATE INDEX IF NOT EXISTS messages_thread_authors ON messages(thread_id, author_id) WHERE thread_id IS NOT NULL AND deleted = 0');
  // 스레드 답글을 채널에도 보낸 사본(meta.fromThreadReply: 답글 번호)을 답글에서 찾습니다. 사본은 늘 chat 이에요. 시스템 글까지 읽으면 meta 가 깨진 줄 하나에 서버가 켜지지 않아요.
  db.exec(`CREATE INDEX IF NOT EXISTS messages_thread_copies ON messages(json_extract(meta, '$.fromThreadReply'))
    WHERE kind = 'chat' AND deleted = 0 AND json_extract(meta, '$.fromThreadReply') IS NOT NULL`);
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
  // own_status·own_note: 신고된 앱 관리자 본인이 저장한 상태와 메모(server.js reportOut). 본인에게만 보이고 진짜 처리(status·resolution_note)는 그대로예요.
  // 본인이 resolved_by 인 줄은 옛 서버가 적은 것이라, 켤 때마다 본인 칸이 빈 줄에만 옮겨 적어요.
  const reportCols = db.prepare('PRAGMA table_info(moderation_reports)').all().map((c) => c.name);
  for (const [name, def] of [['closed_at', 'TEXT'], ['own_status', 'TEXT'], ['own_note', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!reportCols.includes(name)) db.exec(`ALTER TABLE moderation_reports ADD COLUMN ${name} ${def}`);
  }
  if (db.prepare("SELECT 1 FROM pragma_table_info('moderation_reports') WHERE name = 'reporter_id' AND \"notnull\" = 1").get()) {
    // 신고한 사람 칸을 비울 수 없던 모양: 칸의 조건은 고칠 수 없어 표를 새로 만들어 옮겨요(지운 신고의 번호를 다시 쓰지 않게 번호 매기기도)
    const columns = 'id, client_id, reporter_id, target_user_id, kind, room_id, message_id, body_rev, reason, excerpt, note, consent_version, status, version, resolution_note, resolved_by, closed_at, created_at, updated_at';
    db.exec(`BEGIN; DROP TABLE IF EXISTS moderation_reports_next; ${reportsTable('moderation_reports_next')}
      ALTER TABLE moderation_reports_next ADD COLUMN own_status TEXT; ALTER TABLE moderation_reports_next ADD COLUMN own_note TEXT NOT NULL DEFAULT '';
      INSERT INTO moderation_reports_next (${columns}, own_status, own_note) SELECT ${columns}, own_status, own_note FROM moderation_reports;
      DELETE FROM sqlite_sequence WHERE name = 'moderation_reports_next';
      INSERT INTO sqlite_sequence (name, seq) SELECT 'moderation_reports_next', seq FROM sqlite_sequence WHERE name = 'moderation_reports';
      DROP TABLE moderation_reports; ALTER TABLE moderation_reports_next RENAME TO moderation_reports; ${REPORT_INDEXES} COMMIT;`);
  }
  db.exec(`UPDATE moderation_reports SET own_status = status, own_note = resolution_note WHERE resolved_by = target_user_id AND own_status IS NULL;
    UPDATE moderation_reports SET closed_at = updated_at WHERE status IN ('resolved', 'dismissed') AND closed_at IS NULL;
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
  migrateThreadPeople(db);
  migrateMessagePeople(db);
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
  // profile_v: 상태 메시지·색·사진 가운데 하나라도 바뀔 때마다 오르는 번호(바꾼 시각 ms, server.js profileOf 의 faceV). 되돌아가지 않아요.
  if (!ucols.includes('profile_v')) db.exec('ALTER TABLE users ADD COLUMN profile_v INTEGER NOT NULL DEFAULT 0');
  // bot_room: 옛 서비스 봇(예전 토큰 봇) 계정이 있던 채널(사람 계정은 NULL). 옛 봇을 없앤 뒤에도 옛 글의 글쓴이를 "옛 서비스 봇"으로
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
  // recovery_rejected_at: 쓰던 기기에서 새 기기 요청을 거절한 때. 그 뒤 하루 동안은 이메일 인증번호로 비밀번호를 새로 정할 수 없어요(server.js blockedUntil).
  if (!ucols.includes('recovery_rejected_at')) db.exec('ALTER TABLE users ADD COLUMN recovery_rejected_at TEXT');
  // recovery_rejects: 잇달아 거절한 횟수. 두 번까지만 받고, 마지막으로 거절한 때(recovery_rejected_at)부터 7일이 지나면 처음부터 세요(server.js rejectReplacement).
  if (!ucols.includes('recovery_rejects')) db.exec('ALTER TABLE users ADD COLUMN recovery_rejects INTEGER NOT NULL DEFAULT 0');
  // 이름·직함·이메일 공개(본인이 정함, 처음에는 비공개): name·title 은 다른 사람에게 보이는 값이고, 본인이 적은 값은 real_name·real_title 이에요.
  // 이름을 비공개로 두면 name 은 임시 이름(alias, aliasNames.mjs)이고, 직함을 비공개로 두면 title 이 비어요. 그래서 이름을 내보내는 모든 길과 찾기는 name·title 만 읽으면 돼요.
  // 이메일(email)은 로그인에도 써서 그대로 두고, 내보낼 때 show_email 을 봐요(server.js emailFor).
  // alias 가 비어 있으면 아직 옮기지 않은 줄(옛 서버가 만든 계정)이거나 삭제된 계정·옛 서비스 봇이에요(migrateProfilePrivacy).
  if (!ucols.includes('real_name')) db.exec("ALTER TABLE users ADD COLUMN real_name TEXT NOT NULL DEFAULT ''");
  if (!ucols.includes('real_title')) db.exec("ALTER TABLE users ADD COLUMN real_title TEXT NOT NULL DEFAULT ''");
  if (!ucols.includes('alias')) db.exec("ALTER TABLE users ADD COLUMN alias TEXT NOT NULL DEFAULT ''");
  for (const col of ['show_name', 'show_title', 'show_email']) if (!ucols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
  // profile_open: 본인이 고르는 프로필 공개 스위치(이름·직함·이메일·사진을 함께). NULL 은 아직 정하지 않은 계정(이 칸이 생기기 전이나 옛 서버가 만든 계정)이라 서버가 켜질 때 정해요(settleProfiles).
  // show_* 는 회사 밖에서 보이는지예요: 회사 계정은 스위치를 켜도 0 이고, show_email 은 늘 0 이에요. 그래서 옛 서버로 되돌려도 회사 밖에 새지 않아요.
  if (!ucols.includes('profile_open')) db.exec('ALTER TABLE users ADD COLUMN profile_open INTEGER');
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
  if (!acols.includes('org')) db.exec('ALTER TABLE audit ADD COLUMN org TEXT');
  fillAuditOrg(db);
  db.exec("CREATE INDEX IF NOT EXISTS audit_org ON audit(org, id) WHERE org != ''");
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
  // stage_left: 자유 논의로 바꿀 때의 지금 단계. 다시 단계로 진행하면 맨 앞이 아니라 그 단계에서 이어 가요.
  if (!rcols.includes('stage_left')) db.exec('ALTER TABLE rooms ADD COLUMN stage_left TEXT');
  // flow_left: 자유 논의로 바꿀 때의 작업 흐름(할 일 제안) 값. 다시 단계로 진행하면 이 값으로 돌아가요. NULL 이면 남긴 값이 없음(이 열이 생기기 전에 꺼진 방).
  if (!rcols.includes('flow_left')) db.exec('ALTER TABLE rooms ADD COLUMN flow_left INTEGER');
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
  // Turning stages off (NEW.stage IS NULL) keeps the assignment, and turning them on again at the same stage (stage_left) brings it back.
  // The leave/disable triggers below still clear people who go away in between.
  db.exec(`
    DROP TRIGGER IF EXISTS reset_stage_assignment;
    DROP TRIGGER IF EXISTS reset_left_assignment;
    CREATE TRIGGER reset_stage_assignment AFTER UPDATE OF stage, kind ON rooms
    WHEN NEW.stage IS NOT OLD.stage OR NEW.kind != OLD.kind BEGIN
      DELETE FROM stage_past_owners WHERE room_id = OLD.id AND stage_id IS OLD.stage;
      INSERT INTO stage_past_owners (room_id, stage_id, owner_id)
        SELECT room_id, OLD.stage, owner_id FROM stage_assignments
        WHERE room_id = OLD.id AND owner_id IS NOT NULL AND OLD.stage IS NOT NULL;
      DELETE FROM stage_assignments WHERE room_id = OLD.id AND NOT (OLD.kind = 'feature' AND NEW.kind != 'feature')
        AND NOT (OLD.kind != 'feature' AND NEW.kind = 'feature' AND NEW.stage IS OLD.stage_left);
    END;
    CREATE TRIGGER reset_left_assignment AFTER UPDATE OF stage_left ON rooms
    WHEN OLD.stage_left IS NOT NULL AND NEW.stage_left IS NOT NULL AND NEW.stage_left != OLD.stage_left BEGIN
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
  // 링크를 더 쓸 수 없게 되는 그 자리에서 잠근 열쇠를 지웁니다(어느 길로 바뀌든 빠지지 않게 트리거로). 만료는 purge 가 지워요.
  const at = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", linkSpace = '(SELECT space_id FROM rooms WHERE id = room_invite_links.room_id)';
  const endLinks = `UPDATE room_invite_links SET revoked_at = ${at} WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ${at}`;
  const linksOf = 'SELECT l.id FROM room_invite_links l JOIN rooms r ON r.id = l.room_id WHERE l.issued_by =';
  for (const [name, when] of [
    ['closed', 'UPDATE OF accepted_at, revoked_at ON room_invite_links WHEN NEW.accepted_at IS NOT NULL OR NEW.revoked_at IS NOT NULL BEGIN DELETE FROM invite_passes WHERE link_id = NEW.id'],
    ['left_room', `DELETE ON members BEGIN DELETE FROM invite_passes WHERE link_id IN (${linksOf} OLD.user_id AND l.room_id = OLD.room_id);
      DELETE FROM invite_uses WHERE kind = 'room' AND target_id = OLD.room_id AND user_id = OLD.user_id`],
    ['left_space', `DELETE ON space_members BEGIN DELETE FROM invite_passes WHERE link_id IN (${linksOf} OLD.user_id AND r.space_id = OLD.space_id);
      DELETE FROM invite_uses WHERE kind = 'space' AND target_id = OLD.space_id AND user_id = OLD.user_id`],
    ['not_admin', `UPDATE OF is_admin ON space_members WHEN NEW.is_admin = 0 BEGIN DELETE FROM invite_passes WHERE kind = 'space' AND link_id IN (${linksOf} NEW.user_id AND r.space_id = NEW.space_id)`],
    ['suspended', `UPDATE OF status ON users WHEN NEW.status != 'active' BEGIN DELETE FROM invite_passes WHERE link_id IN (${linksOf} NEW.id)`],
    ['history_off', `UPDATE OF history_visible ON rooms WHEN NEW.history_visible = 0 BEGIN DELETE FROM invite_keys WHERE kind = 'room'
      AND version < (SELECT p.version FROM invite_passes p WHERE p.link_id = invite_keys.link_id AND p.kind = 'room') AND link_id IN (SELECT id FROM room_invite_links WHERE room_id = NEW.id)`],
    // 만든 사람이 링크를 만들 자격을 잃으면 아직 쓰지 않은 링크도 그 자리에서 끝냅니다. 자격이 돌아와도 되살아나지 않아요(되살아나면 열쇠 없이 들어와 모두에게 묻게 됨).
    ['link_left_room', `DELETE ON members BEGIN ${endLinks} AND issued_by = OLD.user_id AND room_id = OLD.room_id`],
    ['link_left_space', `DELETE ON space_members BEGIN ${endLinks} AND issued_by = OLD.user_id AND ${linkSpace} = OLD.space_id`],
    ['link_suspended', `UPDATE OF status ON users WHEN NEW.status != 'active' BEGIN ${endLinks} AND issued_by = NEW.id`],
    // 밖 사람의 링크만. 전체 워크스페이스의 링크는 관리자가 아니어도 만들어요
    ['link_not_admin', `UPDATE OF is_admin ON space_members WHEN NEW.is_admin = 0 AND NOT EXISTS (SELECT 1 FROM spaces WHERE id = NEW.space_id AND is_default = 1)
      BEGIN ${endLinks} AND issued_by = NEW.user_id AND ${linkSpace} = NEW.space_id
        AND NOT EXISTS (SELECT 1 FROM users u JOIN space_members s ON s.user_id = u.id AND s.space_id = NEW.space_id WHERE u.email = room_invite_links.email)`],
  ]) db.exec(`CREATE TRIGGER IF NOT EXISTS invite_${name} AFTER ${when}; END`);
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
  settleStrayTasks(db);
  hashSessionTokens(db);
  // 기기별 세션(docs/mobile-design.md 3.4): 예전 세션은 Mac 앱의 것으로 봅니다. 기기 목록에서 가리킬 번호(sid)를 채웁니다.
  // 판정의 제목·메모에 나오는 사람 번호(JSON, 이름은 내보낼 때 실음. server.js namesIn)
  if (!db.prepare('PRAGMA table_info(decisions)').all().some((c) => c.name === 'people')) db.exec("ALTER TABLE decisions ADD COLUMN people TEXT NOT NULL DEFAULT ''");
  const sessCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (!sessCols.includes('sid')) db.exec('ALTER TABLE sessions ADD COLUMN sid TEXT');
  if (!sessCols.includes('client')) db.exec("ALTER TABLE sessions ADD COLUMN client TEXT NOT NULL DEFAULT 'mac'");
  if (!sessCols.includes('device')) db.exec("ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT ''");
  if (!sessCols.includes('last_seen')) db.exec('ALTER TABLE sessions ADD COLUMN last_seen TEXT');
  if (!sessCols.includes('label')) db.exec("ALTER TABLE sessions ADD COLUMN label TEXT NOT NULL DEFAULT ''");
  if (!sessCols.includes('install')) db.exec("ALTER TABLE sessions ADD COLUMN install TEXT NOT NULL DEFAULT ''");
  db.exec('UPDATE sessions SET sid = lower(hex(randomblob(12))) WHERE sid IS NULL');
  db.exec('CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)');
  const endedCols = db.prepare('PRAGMA table_info(ended_sessions)').all().map((c) => c.name);
  if (!endedCols.includes('user_id')) db.exec('ALTER TABLE ended_sessions ADD COLUMN user_id INTEGER');
  for (const c of ['sid', 'client', 'device', 'label', 'install', 'created_at', 'last_seen', 'wiped_at']) if (!endedCols.includes(c)) db.exec(`ALTER TABLE ended_sessions ADD COLUMN ${c} TEXT`);
  db.exec('CREATE INDEX IF NOT EXISTS ended_sessions_user ON ended_sessions(user_id)');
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
  // tool_market: 회사 도구 마켓플레이스의 Git 주소(없으면 빈 글). 그 회사 사람의 앱이 '우리 회사' 목록으로 보여 줘요.
  if (!ocols.includes('tool_market')) db.exec("ALTER TABLE org_settings ADD COLUMN tool_market TEXT NOT NULL DEFAULT ''");
  if (!db.prepare("SELECT 1 AS x FROM meta WHERE key = 'org_auto_approve_reset_1'").get()) {
    const reset = db.prepare('UPDATE org_settings SET auto_approve = 0 WHERE auto_approve != 0').run().changes;
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('org_auto_approve_reset_1', String(reset));
  }
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));
  // 서버 고유 번호: 처음 열 때 한 번 무작위로 만들고 그대로 둡니다. 앱은 이 번호로 이 Mac 의 자료(대화 사본·내 AI 기록 등)를 나눠,
  // 서버 주소가 바뀌어도(DB 를 새 서버로 옮김) 같은 자료를 씁니다. 운영 DB 사본으로 띄운 시험 서버는 --new-server-id 로 새로 만듭니다.
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('server_id', newServerIdValue());
  migrateProfilePrivacy(db, privateProfiles);
  return db;
}

/** 그 임시 이름을 이미 누가 쓰는지: 보이는 이름·본인이 적은 이름·임시 이름, 사람의 봇 별칭과 서비스 봇 이름 */
export function aliasTaken(db, exceptUserId = 0) {
  const same = (col) => `lower(replace(${col}, ' ', '')) = ?1`;
  const row = db.prepare(`SELECT 1 FROM users WHERE id != ?2 AND (${same('name')} OR ${same('real_name')} OR ${same('alias')})
    UNION ALL SELECT 1 FROM personal_bots WHERE alias_key = ?1 UNION ALL SELECT 1 FROM svc_bots WHERE name_key = ?1 AND deleted_at IS NULL LIMIT 1`);
  return (key) => !!row.get(key, exceptUserId);
}

/**
 * 공개 여부가 없는 계정(이 판으로 올릴 때 이미 있던 계정, 옛 서버로 되돌린 사이 가입한 계정)의 이름·직함을 real_* 로 옮기고 임시 이름을 하나씩 뽑아요.
 * 줄마다 alias 로 옮겼는지 봐서 여러 번 열어도 결과가 같고, 한 묶음으로 저장해요.
 */
function migrateProfilePrivacy(db, privateProfiles) {
  const people = "status != 'deleted' AND bot_room IS NULL";
  // 옛 서버로 되돌린 사이: 삭제한 계정에 남은 값은 지우고, 바꾼 이름·직함은 본인이 적은 값으로 받아요(보이는 값은 공개 여부대로 되돌림).
  const shown = "CASE WHEN show_name = 1 THEN real_name ELSE alias END", shownTitle = "CASE WHEN show_title = 1 THEN real_title ELSE '' END";
  const fresh = db.prepare(`SELECT id, name, title FROM users WHERE alias = '' AND ${people} ORDER BY id`).all();
  const drifted = db.prepare(`SELECT 1 FROM users WHERE (status = 'deleted' AND (alias != '' OR real_name != '' OR real_title != '' OR show_email != 0))
    OR (alias != '' AND ${people} AND (name != ${shown} OR title != ${shownTitle})) LIMIT 1`).get();
  if (!fresh.length && !drifted) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec("UPDATE users SET real_name = '', real_title = '', alias = '', show_name = 0, show_title = 0, show_email = 0, profile_open = NULL WHERE status = 'deleted' AND (alias != '' OR real_name != '' OR real_title != '' OR show_email != 0)");
    db.exec(`UPDATE users SET real_name = name, name = CASE WHEN show_name = 1 THEN name ELSE alias END WHERE alias != '' AND ${people} AND name != ${shown}`);
    db.exec(`UPDATE users SET real_title = title, title = CASE WHEN show_title = 1 THEN title ELSE '' END WHERE alias != '' AND ${people} AND title != ${shownTitle}`);
    if (fresh.length) {
      const all = (sql) => db.prepare(sql).all().map((r) => r.k);
      const used = new Set([...['name', 'real_name', 'alias'].flatMap((col) => all(`SELECT ${col} AS k FROM users WHERE ${col} != ''`)).map(nameKey),
        ...all('SELECT alias_key AS k FROM personal_bots'), ...all('SELECT name_key AS k FROM svc_bots WHERE deleted_at IS NULL')]);
      // 본인의 언어: 앱에서 고른 언어, 고르지 않았으면 알림을 받는 폰의 언어, 둘 다 모르면 한국어(옛 앱의 언어, requestLocale.mjs FALLBACK_LOCALE)
      const picked = db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = 'language'");
      const phone = db.prepare("SELECT lang FROM push_devices WHERE user_id = ? AND lang != '' LIMIT 1");
      const langOf = (id) => {
        let own = '';
        try { own = JSON.parse(picked.get(id)?.value || '""'); } catch { /* 읽을 수 없으면 고르지 않은 것으로 */ }
        return (own && own !== 'auto' ? own : phone.get(id)?.lang) || 'ko';
      };
      const show = privateProfiles ? 0 : 1;
      const move = db.prepare(`UPDATE users SET real_name = name, real_title = title, alias = ?1, name = CASE WHEN ?2 = 1 THEN name ELSE ?1 END, title = CASE WHEN ?2 = 1 THEN title ELSE '' END,
        show_name = ?2, show_title = ?2, show_email = ?2 WHERE id = ?3`);
      for (const u of fresh) {
        const alias = newAlias(langOf(u.id), (key) => used.has(key));
        used.add(nameKey(alias));
        move.run(alias, show, u.id);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {} // SQLite 가 먼저 되돌렸으면 원래 오류를 돌려줘요
    throw error;
  }
}

/**
 * 프로필 공개 스위치(profile_open)를 정하지 않은 계정을 정하고, 회사 밖에서 보이는 값을 스위치에 맞춰요. 회사인지는 서버 설정(공개 메일 도메인)이 정해서 서버가 켜질 때마다 불러요.
 * 공개로 정했는데 회사 밖에서 보이는 값이 가려져 있으면 비공개로 봐요: 서버를 옛 판으로 되돌린 사이 본인이 가렸거나(옛 판은 profile_open 을 몰라요),
 * 회사 메일이던 도메인이 공개 메일이 된 계정이라, 묻지 않고 공개하지 않아요.
 * 정하지 않은 계정: 회사 계정은 공개(회사 안에서는 이미 진짜 이름이 보이던 계정이에요), 그 밖의 계정은 이름과 직함을 모두 공개해 두었을 때만 공개.
 */
export function settleProfiles(db, { privateProfiles, companyOf }) {
  const rows = db.prepare(`SELECT id, email, name, title, real_name, real_title, alias, profile_open, show_name, show_title, show_email
    FROM users WHERE alias != '' AND status != 'deleted' AND bot_room IS NULL`).all();
  const put = db.prepare('UPDATE users SET profile_open = ?, name = ?, title = ?, show_name = ?, show_title = ?, show_email = ?, profile_v = MAX(profile_v + 1, ?) WHERE id = ?');
  const fixes = [];
  for (const u of rows) {
    const company = !!companyOf(u.email);
    const shown = !!u.show_name && (!!u.show_title || !u.real_title);
    const settled = privateProfiles && u.profile_open === 1 && !company && !shown ? 0 : u.profile_open;
    const open = settled ?? (!privateProfiles ? u.show_name : Number(company || shown));
    const out = privateProfiles ? Number(!!open && !company) : u.show_name;
    const title = privateProfiles ? out : u.show_title, email = privateProfiles ? 0 : u.show_email;
    const next = [open, out ? u.real_name : u.alias, title ? u.real_title : '', out, title, email];
    if ([u.profile_open, u.name, u.title, u.show_name, u.show_title, u.show_email].some((v, i) => v !== next[i])) fixes.push([...next, Date.now(), u.id]);
  }
  if (!fixes.length) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const f of fixes) put.run(...f);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {} // SQLite 가 먼저 되돌렸으면 원래 오류를 돌려줘요
    throw error;
  }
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
//   svc_bots        봇 하나. 이름·핸들·주인·상태·누가 부를 수 있나·플랫폼 이름만 평문이고, 목적·지시·모델·폴더는 주인 열쇠로 잠근 sealed(키 svcbot:<번호>)예요.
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
    //   svc_gh_left        사람이 끊은 설치: GitHub 목록에 남아 있어도 그 사람이 그 계정을 다시 고를 때까지 가져오지 않아요
    //   svc_gh_states      브라우저 왕복(앱 만들기·설치·계정 잇기)의 state 한 번 쓰기, 1시간
    //   svc_gh_deliveries  받은 전달 번호·본문 지문 24시간(중복 거르기) + 관리자 화면 "최근 전달 20개"(이벤트·결과 코드만, 본문 없음)
    //   svc_gh_pr_state    PR 마다 CI·리뷰·병합 가능 상태(기다리는 까닭, 병합 충돌은 없음 → 있음으로 바뀔 때만 이벤트). 제목·주소·브랜치 이름은 잠그지 않은 값이라
    //                      그 저장소를 고른 봇이 있을 때만 두고, 봇·연결·설치·계정이 없어지면 지워요(PR_STATE_UNSEEN). 끝난 PR 은 7일 뒤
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
    db.exec(`CREATE TABLE IF NOT EXISTS svc_gh_left (
      connection_id INTEGER NOT NULL,
      installation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (connection_id, installation_id, user_id)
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
    // 회사(이메일 도메인)가 한 번 만들어 구성원이 함께 쓰는 Google OAuth 클라이언트. 비밀값은 서버 보관 열쇠로 잠가요(AAD svcgoogle:<도메인>).
    // 사람의 연결이 아니라서 svc_connections 와 따로 둬요(남의 봇이 연결로 고를 수 없게)
    db.exec(`CREATE TABLE IF NOT EXISTS svc_google_orgs (
      org TEXT PRIMARY KEY,
      client_hint TEXT NOT NULL DEFAULT '',
      testing INTEGER NOT NULL DEFAULT 0,
      secret_enc TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    // 1단계 표에 미뤄 둔 칸(PR 8): 봇의 외부 허용 목록·목록 밖 요청 처리, 트리거의 연결·원본에도 답·고른 이벤트, 대기열·실행의 답할 곳·권한 상한·봇 사슬 깊이
    const addCols = (table, cols) => {
      const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
      const miss = cols.filter(([name]) => !have.has(name));
      for (const [name, def] of miss) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
      return miss.length > 0;
    };
    addCols('svc_bots', [['ext_ask_list', "TEXT NOT NULL DEFAULT '[]'"], ['ext_unknown', "TEXT NOT NULL DEFAULT 'note'"],
      ['away_told_at', 'INTEGER'], ['host_seen_at', 'INTEGER'], // Mac 이 꺼져 있어 하지 못했다고 주인의 폰에 알린 때와 그 Mac 이 일을 받으러 온 때: 봇마다 한 번만 알리게(svcBots.js toldAway)
      ['host_name', "TEXT NOT NULL DEFAULT ''"], // 실행 Mac 의 이름(주인에게만): 다른 Mac 에서 하는 일이 어디서 도는지 보여 줘요. 옛 앱이 만든 봇은 그 Mac 이 일을 받을 때 채워져요
      ['platform', "TEXT NOT NULL DEFAULT ''"], // 이 봇이 일하는 플랫폼 이름(주인의 앱이 설정을 저장할 때 함께 적음). 부를 수 있는 채널 사람에게만 알려요: 부르기 전에 내 글이 어디로 가는지 묻게(정함 140). ''는 모름
      ['creation_id', "TEXT NOT NULL DEFAULT ''"]]); // 앱이 만들기 한 번에 하나씩 붙인 번호: 답을 잃고 다시 보내도 봇이 둘 생기지 않게. 번호를 모르는 앱(1.0.97 까지)의 봇은 비어요
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS svc_bots_creation ON svc_bots(owner_id, creation_id) WHERE creation_id != ''");
    addCols('svc_bot_triggers', [['connector_id', 'INTEGER'], ['reply_source', 'INTEGER NOT NULL DEFAULT 0'], ['events', "TEXT NOT NULL DEFAULT '{}'"]]);
    addCols('svc_bot_inbox', [['ext_ref', "TEXT NOT NULL DEFAULT ''"], ['ext_asker', "TEXT NOT NULL DEFAULT ''"], ['cap', "TEXT NOT NULL DEFAULT ''"], ['depth', 'INTEGER NOT NULL DEFAULT 0']]);
    addCols('svc_bot_runs', [['source', "TEXT NOT NULL DEFAULT ''"], ['ext_ref', "TEXT NOT NULL DEFAULT ''"], ['ext_reply', "TEXT NOT NULL DEFAULT ''"], ['ext_reply_error', "TEXT NOT NULL DEFAULT ''"], ['depth', 'INTEGER NOT NULL DEFAULT 0']]);
    // PR 13: 실행에 주인이 단 표시(둘러보기 제안 s<번호> = asked·dismissed, 기억 정리 reverted). 내용은 없어요.
    addCols('svc_bot_runs', [['marks', "TEXT NOT NULL DEFAULT '{}'"]]);
    db.exec("CREATE INDEX IF NOT EXISTS svc_bot_triggers_auto_due ON svc_bot_triggers(next_at) WHERE kind IN ('lookaround', 'upkeep') AND state = 'on'");
    // 서버 보안 검토(2026-12-03) 고침
    //   svc_bot_inbox.lease_token  받을 때마다 새로 만드는 임대 토큰(세대). 연장·끝·돌려놓기·실행 고치기·원본 답은 이 값이어야 해요(svcBots.js leased·runLease)
    addCols('svc_bot_inbox', [['lease_token', 'TEXT']]);
    //   svc_bot_inbox.held         받아 갔지만 주인이 보내기를 허용할 때까지 시작하지 않은 요청(1). 임대가 끝나도 해 본 것으로 세지 않아요(svcBots.js sweepQueue)
    //   svc_bot_inbox.began        한 번이라도 시작한 요청(1): 끊겨 다시 줄 섰어도 하던 데서 이어 하게, 새 회차가 와도 건너뛰거나 다른 채널로 옮기지 않아요. 사람이 [다시 하기]한 것도 1(svcTriggers.js dropWaiting)
    addCols('svc_bot_inbox', [['held', 'INTEGER NOT NULL DEFAULT 0']]);
    if (addCols('svc_bot_inbox', [['began', 'INTEGER NOT NULL DEFAULT 0']])) db.exec('UPDATE svc_bot_inbox SET began = 1 WHERE tries > held'); // 이 칸이 없던 판에서는 Mac 이 받자마자 시작했어요
    //   svc_bot_runs.message_id    부른 글(멘션으로 시작한 실행). 카드가 올라오기 전에는 그 글 아래에 기다리는 까닭을 보여요(svcBots.js callLines)
    //   svc_bot_runs.bot_name      부른 채널에서 봇을 뺄 때의 이름. 그 뒤에 바꾼 이름이 옛 채널의 줄에 보이지 않게 해요
    addCols('svc_bot_runs', [['message_id', 'INTEGER'], ['bot_name', "TEXT NOT NULL DEFAULT ''"]]);
    db.exec('CREATE INDEX IF NOT EXISTS svc_bot_runs_message ON svc_bot_runs(message_id) WHERE message_id IS NOT NULL');
    //   svc_bot_ext_posts.connection_id·post_id  우리 글은 연결마다 기억(열쇠 ext_post_id = `<연결>:<글 번호>`), post_id 는 봇→봇 깊이를 이어받을 때 찾는 글 번호
    addCols('svc_bot_ext_posts', [['connection_id', 'INTEGER'], ['post_id', "TEXT NOT NULL DEFAULT ''"]]);
    // 연결이 끊긴 뒤 다시 연결하기(2026-12-23, MA6b-05)
    //   svc_bot_connectors.lost     끊길 때 어디에 연결돼 있었나 {base, account, on}. 같은 곳에 다시 연결하면 고른 곳과 자동 실행을 이어 써요
    //   svc_bot_triggers.paused_by  '' 사람이 멈춤 · 'conn' 연결이 꺼지거나 끊겨 멈춤(연결이 돌아오면 다시 켜요) · 'consent' AI 로 보내기를 허용하지 않아 멈춤(허용하면 앱이 다시 켜요)
    addCols('svc_bot_connectors', [['lost', "TEXT NOT NULL DEFAULT ''"]]);
    //   svc_bot_connectors.scope_ids  고른 저장소·프로젝트의 번호({ 이름: 번호 }). 번호로 알아보고 이름은 보여 주기만 해요(connectors/repoNames.js)
    //   svc_gh_pr_state.repo_id       그 PR·MR 이 든 저장소의 번호(0 이면 번호를 적기 전의 줄). 제목을 이름이 아니라 이 번호로 찾아요
    //   scope_ids_conn · repo_id_at    번호를 적은 연결과 때. 1.0.97 로 되돌린 동안에는 연결과 줄만 바뀌고 번호는 남아서, 어긋난 번호는 켤 때 비워요(다음 소식이나 화면을 열 때 다시 채워요)
    addCols('svc_bot_connectors', [['scope_ids', "TEXT NOT NULL DEFAULT '{}'"], ['scope_ids_conn', 'INTEGER']]);
    //   svc_gh_requests.account_id    승인을 기다리는 조직의 GitHub 번호('' 이면 알아내지 못함)
    addCols('svc_gh_requests', [['account_id', "TEXT NOT NULL DEFAULT ''"]]);
    addCols('svc_gh_pr_state', [['repo_id', 'INTEGER NOT NULL DEFAULT 0'], ['repo_id_at', 'INTEGER']]);
    db.exec("UPDATE svc_bot_connectors SET scope_ids = '{}' WHERE scope_ids != '{}' AND scope_ids_conn IS NOT connection_id");
    db.exec('UPDATE svc_gh_pr_state SET repo_id = 0 WHERE repo_id != 0 AND repo_id_at IS NOT updated_at');
    db.exec('CREATE INDEX IF NOT EXISTS svc_gh_pr_state_repo ON svc_gh_pr_state(connection_id, repo_id, number)');
    addCols('svc_bot_triggers', [['paused_by', "TEXT NOT NULL DEFAULT ''"]]);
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

/**
 * WAL 파일을 비워요. secure_delete 는 DB 파일만 덮어서, 지우기 전의 쪽이 WAL 에 남아 있을 수 있어요(다시 쓰일 때까지, 크게 자란 뒤면 서버를 다시 켤 때까지).
 * 백업이 읽는 중이면 기다리지 않아요 → 비웠는지(false 면 부른 쪽이 뒤에 다시 해요)
 */
export function trimWal(db) {
  db.exec('PRAGMA busy_timeout = 0');
  try { return !db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy; } finally { db.exec('PRAGMA busy_timeout = 3000'); }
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

/** 그 연결에서 그 저장소를 고른 봇이 하나도 없는 PR·MR 상태 줄 지우기(제목이 평문이라 쓸 곳이 없어지면 남기지 않아요) */
// 보는 저장소 목록(연결#번호, 번호를 아직 모르는 것만 연결:이름)을 한 번만 만들어 견줘요. 번호를 아는 이름에 번호 없이 적힌 줄은 남의 것일 수 있어 남기지 않아요.
// PR 줄마다 목록을 다시 훑으면 봇 50 × 저장소 30 에서 서버가 몇 초 멈춰요.
// 두 칸을 함께 견주는 NOT IN 도 없는 줄마다 목록을 끝까지 훑어서, 한 글자열로 이어 견줘요. 깨진 scopes 는 고른 것이 없는 것으로 봐요
const each = (col, empty) => `json_each(CASE WHEN json_valid(c.${col}) THEN c.${col} ELSE '${empty}' END)`;
const PICKS = 'svc_bot_connectors c JOIN svc_connections s ON s.id = c.connection_id';
export const PR_STATE_UNSEEN = `DELETE FROM svc_gh_pr_state WHERE connection_id || '#' || repo_id NOT IN (
  SELECT s.id || '#' || i.value FROM ${PICKS}, ${each('scope_ids', '{}')} i WHERE i.value IS NOT NULL) AND connection_id || ':' || repo NOT IN (
  SELECT s.id || ':' || j.value FROM ${PICKS}, ${each('scopes', '[]')} j WHERE j.value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${each('scope_ids', '{}')} i WHERE i.key = j.value))`;

// 서비스 봇 번호가 적힌 표(봇 줄 svc_bots 는 빼고). 봇을 가리키는 표를 새로 만들면 여기에 더해요(시험 svcLeftovers.test.js 가 빠진 표를 찾아요).
const SVC_BOT_TABLES = ['svc_bot_places', 'svc_bot_inbox', 'svc_bot_runs', 'svc_bot_audit', 'svc_bot_hooks', 'svc_bot_triggers', 'svc_bot_connectors', 'svc_bot_ext_posts',
  'svc_ext_asks', 'svc_ext_hits', 'svc_ext_guides', 'svc_ext_calls', 'svc_gh_calls', 'svc_gh_states', 'svc_slack_states', 'svc_slack_threads'];
/** 지운 서비스 봇에 딸린 줄을 모두 지워요: 요청·실행·답 요약·감사 기록·자동 실행·받는 주소·연결·받은 기록. 부르는 쪽의 트랜잭션 안에서 불러요 */
export function eraseSvcBotRows(db, botId) {
  db.prepare('DELETE FROM svc_hook_seen WHERE hook_id IN (SELECT id FROM svc_bot_hooks WHERE bot_id = ?)').run(botId);
  for (const table of SVC_BOT_TABLES) db.prepare(`DELETE FROM ${table} WHERE bot_id = ?`).run(botId);
  db.exec(PR_STATE_UNSEEN);
}

// hangul-ok-start: 신고 글에 적힌 이름을 알아보는 말과, 계정을 지울 때 남기는 저장 이름(데이터)
// 신고 설명에서 탈퇴한 사람의 이름과 메일을 빼는 함수. 낱말과 가를 수 없으면 이름이 남지 않는 쪽이고, 흔한 낱말인 이름이 조사 없이 말 가운데에 온 것만 남겨요. 경계는 시험(reportReporterLeft.test.js)의 표에 있어요.
const [APART, ENDS] = ['(?<![\\p{L}\\p{N}_])', '(?![\\p{L}\\p{N}_])'];
const MORE = `(?:은|는|이|가|을|를|도|만|의|요)?${ENDS}`; // 조사 뒤에 하나 더 오는 조사: '이수와는'
const JOSA = `(?:이?(?:가|는|를|와|랑|도|야|의|께)|이|은|을|과|아)${MORE}`;
// 혼자 쓰지 않는 말이라 띄어 써도 붙여 쓴 것과 같게 봐요: '이수 입니다', '이수 한테만'
const COPULA = '(?:이?라(?:고|는|서|니| ?[합해부])|인데|입니|이?[에예]요)'; // '이수에요'·'이수이예요'처럼 틀리게 적은 것도
const BOUND = `(?:${COPULA}|이?(?:한테|에게|께서))`; // '지훈이한테'
const TITLE = '(?:팀장|실장|부장|차장|과장|대리|주임|사원|선임|책임|수석|매니저|대표)';
// 조사 말고도 두 글자 이름 뒤에 붙는 말(김훈만·김훈네·김훈이고·김훈팀장)
const NAME_TAIL = `(?:만|처럼|하고|보다|부터|까지|밖에|조차|마저|뿐|마다|로|나|더러|네|인)${MORE}|(?:드림|올림|배상|임)${ENDS}|이[고구며라다었지니란]|였|인지|${TITLE}`;
// 이름이기도 한 두 글자 낱말: 글에 그냥 낱말로 나올 수 있어 앞뒤 말로 가려요. 여기에 없는 두 글자 이름은 따로 선 자리면 어디서나 빼요.
// 낱말이라도 신고 글에서는 거의 사람 이름인 것(지혜·지수·은혜·유리·민주)은 넣지 않아요: 이름이 남지 않는 쪽이 먼저예요
const COMMON_WORDS = new Set(`수정 지연 미정 인성 연수 인수 경주 진주 장미 태양 승리 정의
  가을 가지 거울 겨울 구름 그림 기쁨 나무 나비 나라 달빛 마음 모두 무리 미래 미리 미소 바다 바람 바로 별빛 보라 봄날 사과 사랑 사이 새벽 소리 소원 시원 아침 여름 여유 열매 영원 우리 우주 자유 정직 진실 축복 하나 하늘 하루 햇살 행복 호수 희망
  강의 강제 강조 고객 고민 고의 고장 공간 공개 공고 공사 공유 공지 구성 구역 권리 권한 기간 기록 기분 기사 남자 남편 노래 도구 도움 문서 문의 문자 문장 문제 민원 박수 반복 방금 방문 방법 방송 방해 배상 배송 배정 변경 변동 서로 서류 서버 선물 선정 성격 성명 성적 성희 소개 소속 소식 손님 손해 신경 신고 신규 신분 신청 심각 안건 안내 안녕 안전 양식 양심 양해 여기 여러 여부 여자 여행 연결 연락 연속 연차 오늘 오류 오전 오해 오후 우선 원래 원인 유료 유지 유출 유포
  이거 이건 이것 이게 이내 이동 이력 이미 이번 이사 이상 이수 이야 이용 이유 이이 이익 이전 이제 이중 이직 이하 이해 이후 임시 임원 임의 장난 장소 장애 전달 전문 전부 전송 전체 전화 정답 정도 정리 정말 정보 정상 정식 정원 정지 정확 조건 조금 조사 조용 조정 조직 조회 주말 주문 주소 주의 주장 지금 지난 지속 지시 지역 지원 진짜 진행 차단 차례 차별 차이 채널 최고 최근 최대 최초 추가 추천 태도 표시 표정 피해 하지 한국 한번 한편 허락 허위 현재 홍보 황당`.split(/\s+/));
// 흔한 낱말인 이름을 알아보는 앞뒤 말: 신고한 사람을 가리키는 이름표, 부서, 글을 맺는 '드림' 앞에서 선물을 꾸미는 말(큰 사랑 드림), 이름이 시작될 수 있는 자리(줄 처음, 문장 끝·줄표·여는 괄호 뒤), 줄의 나머지에 글자가 없음(전화번호는 괜찮음). 말을 더 넣기 전에 시험의 두 쪽 표로 견줘요
const WHO = '(?:신고자|신고인|제보자|보고자|작성자|글쓴이|보낸 ?사람|성명)';
const MINE = `${APART}(?:제|내|저의|본인) ?`;
const ORG = `(?:[\\p{L}\\p{N}]{1,20}팀|[\\p{L}\\p{N}]{2,20}(?:과|부|실|센터|파트))(?: ?${TITLE})?`; // '기획팀'·'인사과 대리'. 한 글자 뒤의 '과·부·실'은 결과·전부·사실 같은 낱말
const GIFT = '(?:큰|작은|깊은|많은|좋은|예쁜|고운|밝은|환한|따뜻한|따스한|행복한|즐거운|진한|한결같은|변함없는|끝없는|넘치는|가득한|언제나|늘|항상|모두|온)';
const SENTENCE_END = '(?:(?<!\\d)[.!?…~]|(?:니다|죠|(?<![필수주중개])요)[ .,!?…~]*)';
const [MARKS, FEW] = ['[^\\p{L}\\p{N}\\n]*', '[^\\p{L}\\p{N}\\n]{1,3}'];
const START = `(?:^${MARKS}|(?:\\s[-–—]|[(（]|${SENTENCE_END})(?:${FEW})?)`;
const REST = `${MARKS}(?:0\\d[\\d -]{7,12}${MARKS})?$`;
const NAMED = `(?=이[고구며]|임${ENDS})`; // '제 이름은 이수이고', '저는 이수임'
const NEXT_JOSA = { 가: '이', 는: '은', 를: '을', 와: '과', 랑: '이랑' }; // '계정' 뒤에 맞는 조사
function nameCleaner({ name, email }) {
  const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordOf = (s) => {
    const it = quote(s);
    const two = /^[가-힣]{2}$/.test(s);
    if (two || [...s].length === 1) { // 한 글자('나')는 멘션(@)일 때만
      const called = `(?= ?님| ?씨(?:${ENDS}|${JOSA}|${BOUND})|${JOSA}| ?${BOUND})`;
      const at = `(?<=@)${it}(?:${called}|${ENDS})`;
      if (!two) return new RegExp(at, 'gu');
      if (!COMMON_WORDS.has(s)) return new RegExp(`${APART}${it}(?:${called}|${ENDS}|(?=${NAME_TAIL}))`, 'gu');
      const org = `(?:${ORG}${FEW})?`; // 이름 앞에 적은 부서: '기획팀 이수', '[인사과] 이수', '기획팀/이수'
      const signed = [
        `(?<=${START}${org})${it}(?=(?: ?[^\\p{L}\\p{N}\\s]{1,2} ?${ORG})?${REST})`, // 한 줄에 이름만('- 이수', '이수 / 기획팀', '이수 010-…')이나 줄 끝('신고합니다. 이수', '… (기획팀 이수)')
        `${APART}(?<!${APART}${GIFT} )${it}(?= ?(?:드림|올림)${ENDS}| 배상${REST})`, // '이수 드림', '이수 배상'
        `(?<=(?:(?:${WHO}|작성)(?: ?이름)? ?[:：=]|${MINE}이름[은이]) ?${org})${it}(?:${ENDS}|${NAMED})`, // '작성: 이수', '제 이름은 이수'
        // 이름표가 흐리면 말이 이어질 때('이름: 이수 여부') 낱말로 봐요. '이름' 앞에 다른 낱말이 있으면('방 이름은 하나이고') 사람의 이름표가 아니에요
        `(?<=(?:${WHO}|${APART}저는|(?:(?<![\\p{L}\\p{N}] ?)|${SENTENCE_END} ?|${MINE})이름은?(?: ?[:：=])?) ?${org})${it}(?:${ENDS}(?![ \\t]*\\p{L})|${NAMED})`,
        // '우리'만은 '우리(개발팀)한테만'·'우리 팀장입니다'·'우리 신고해요'처럼 늘 쓰는 말이라 빼요
        ...(s === '우리' ? [] : [
          `(?<=${START}|${APART}저 )${it}(?= ?[(（](?:[^()（）\\n]{0,20}[^()（）\\p{L}\\p{N}\\n])?${ORG}[)）]| 신고(?:합|해|하|할|드))`, // '이수(기획팀)…', '저 이수 신고할 게 있어요'. 앞에 다른 낱말이 있으면('기술 지원(인프라팀)') 낱말로 봐요
          `(?<=${APART}${ORG} )${it}(?= ?${TITLE})`, // '기획팀 이수 사원'
          `${APART}${it}(?= ?${TITLE}${COPULA})`, // '이수 대리입니다'
        ]),
      ];
      return new RegExp(`(?=${it})(?:${[at, `${APART}${it}${called}`, ...signed].join('|')})`, 'gmu');
    }
    // 세 글자부터의 한글 이름은 뒤에 무엇이 붙어도, 그 밖의 이름은 끊겼거나 한글이 붙었을 때(숫자로 끝나면 끊겼을 때만). 'Will'과 'will'이 갈리게 대소문자는 두 낱말부터 가리지 않아요
    const end = /[가-힣]$/.test(s) ? '' : /(?:\p{N}|_)$/u.test(s) ? ENDS : `(?:${ENDS}|(?=[가-힣]))`;
    return new RegExp(`${APART}${it}${end}`, /\s/.test(s) ? 'giu' : 'gu');
  };
  const names = [...new Set([name, name.split(/[(（[［{<]/)[0]].map((s) => s.trim()).filter(Boolean))]; // '김민수 (개발팀)'이면 '김민수'도
  const words = [...(email ? [new RegExp(quote(email), 'gi')] : []), ...names.map(wordOf)];
  return (text) => {
    const cut = words.reduce((s, word) => s.replace(word, '\0'), text); // 받을 때 제어 문자를 빼서(reportText) \0 은 글에 없어요
    if (cut === text) return text;
    if (!/[가-힣]/.test(/\p{L}/u.test(cut) ? cut : name)) return cut.replaceAll('\0', 'Deleted account'); // 글의 언어로. 이름만 적었으면 이름의 언어로
    return cut.replace(new RegExp(`\0(?: ?님)?(?:이?([가는를와랑])(?=${MORE})|이(?=한테|에게|께서))?`, 'gu'), (_, josa) => `삭제된 계정${NEXT_JOSA[josa] || ''}`);
  };
}
// 처리 전 신고는 신고한 사람이 탈퇴해도 관리자가 볼 수 있게 남기고, 그 사람과 이어지는 것만 빼요: 번호, 둘뿐인 다이렉트 메시지의 번호, 설명과 처리 메모에 적힌 이름과 메일.
// 신고된 메시지의 발췌는 고치지 않아요(증거이고, 신고된 사람이 자기 글과 견주면 바뀐 자리로 누가 신고했는지 알게 돼요). 본인에 대한 신고에 남긴 메모(own_note)도 그 사람만 보는 자기 글이라 그대로예요.
function leaveReports(db, userId, user) {
  // 보이던 이름과 본인이 적은 이름, 임시 이름을 모두 찾아요(신고한 사람이 어느 이름을 적었는지 알 수 없어요)
  const cleaners = [...new Set([user.real_name || user.name, user.name, user.alias || user.name])].map((name) => nameCleaner({ name, email: user.email }));
  const clean = (text) => cleaners.reduce((s, one) => one(s), text);
  db.prepare("UPDATE moderation_reports SET room_id = NULL, message_id = NULL, body_rev = NULL WHERE reporter_id = ? AND room_id IN (SELECT id FROM rooms WHERE kind = 'dm')").run(userId);
  const save = db.prepare('UPDATE moderation_reports SET reporter_id = NULL, note = ?, resolution_note = ? WHERE id = ?');
  for (const r of db.prepare('SELECT id, note, resolution_note FROM moderation_reports WHERE reporter_id = ?').all(userId)) save.run(clean(r.note), clean(r.resolution_note), r.id);
}
// hangul-ok-end

// 복원 시에도 같은 규칙으로 처리하는 저장소 작업입니다. 호출자가 본인 확인·인계 검사와 기기 종료를 다룹니다.
// 남은 글과 열쇠의 외래 키를 위해 익명 참조 행과 공개 열쇠는 보존합니다. 로그인용 값과 잠긴 개인 열쇠는 지웁니다.
export function eraseAccountData(db, userId, at, grantProofKey) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = db.prepare("SELECT email, name, real_name, alias, public_key, sign_public_key FROM users WHERE id = ? AND status != 'deleted'").get(userId);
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
    const spaces = db.prepare('SELECT space_id FROM space_members WHERE user_id = ?').all(userId).map((r) => r.space_id); // 구성원 줄을 지우기 전에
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
      "DELETE FROM moderation_reports WHERE reporter_id = ?1 AND status IN ('resolved', 'dismissed')", // 처리 전 신고는 아래 leaveReports 에서 남겨요
      'DELETE FROM user_blocks WHERE user_id = ?1 OR target_id = ?1',
      'UPDATE moderation_reports SET resolved_by = NULL WHERE resolved_by = ?1',
      'DELETE FROM sessions WHERE user_id = ?1',
      'DELETE FROM user_prefs WHERE user_id = ?1',
      'DELETE FROM user_settings WHERE user_id = ?1',
      'DELETE FROM bookmarks WHERE user_id = ?1',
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
      // 서버 연결(GitHub 앱)의 PR 상태 줄(제목·주소·브랜치 이름)은 그 저장소를 보는 봇이 더 없으면 지워요
      `${PR_STATE_UNSEEN} AND ?1 IS NOT NULL`,
      "DELETE FROM svc_connections WHERE owner_id = ?1 AND scope = 'user'",
      'UPDATE svc_connections SET owner_id = NULL WHERE owner_id = ?1', // 서버 연결(GitHub 앱)은 만든 관리자가 떠나도 남아요
      // 설치하고 돌아오기 전에 GitHub 알림이 먼저 오면 주인 없는 줄(0)이 남아요. 그 사람의 개인 계정 것이면 GitHub 계정 이름이라 함께 지워요
      "DELETE FROM svc_gh_installs WHERE user_id = 0 AND account_type = 'User' AND account_id IN (SELECT ext_id FROM ext_identities WHERE provider = 'github' AND user_id = ?1)",
      'DELETE FROM ext_identities WHERE user_id = ?1',
      'DELETE FROM svc_ext_asks WHERE owner_id = ?1 OR asker_id = ?1',
      'DELETE FROM svc_ext_hits WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      'DELETE FROM svc_ext_guides WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      'DELETE FROM svc_bot_ext_posts WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      // GitHub 앱 연결(PR 9): 내가 설치·확인한 설치 기록·승인 대기 요청·브라우저 왕복·부르기 기다림 글(GitHub 쪽 설치는 GitHub 에서 지워요)
      'DELETE FROM svc_gh_installs WHERE user_id = ?1',
      'DELETE FROM svc_gh_requests WHERE user_id = ?1',
      'DELETE FROM svc_gh_left WHERE user_id = ?1',
      'DELETE FROM svc_gh_states WHERE user_id = ?1',
      'DELETE FROM svc_gh_calls WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      // Slack 연결(PR 11): 브라우저 왕복·봇이 있는 스레드(봇 앱은 봇을 지울 때 Slack 에서 지워요)
      'DELETE FROM svc_slack_states WHERE user_id = ?1',
      'DELETE FROM svc_slack_threads WHERE bot_id IN (SELECT id FROM svc_bots WHERE owner_id = ?1)',
      'DELETE FROM svc_bots WHERE owner_id = ?1',
      'UPDATE svc_bot_runs SET asker_id = NULL WHERE asker_id = ?1',
      `UPDATE svc_bots SET ask_list = (SELECT json_group_array(value) FROM json_each(ask_list) WHERE value != ?1)
        WHERE json_valid(ask_list) AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(ask_list) THEN ask_list ELSE '[]' END) WHERE value = ?1)`,
      'UPDATE svc_bot_audit SET actor_id = NULL WHERE actor_id = ?1',
      'DELETE FROM previous_author_lookups WHERE user_id = ?1',
      'DELETE FROM stage_presets WHERE user_id = ?1',
      'DELETE FROM user_lookups WHERE user_id = ?1 OR target_id = ?1',
      'DELETE FROM key_trust WHERE user_id = ?1',
      'DELETE FROM key_pins WHERE user_id = ?1',
      'DELETE FROM signup_default_grants WHERE user_id = ?1',
      'DELETE FROM key_restores WHERE user_id = ?1',
      'DELETE FROM key_requests WHERE user_id = ?1',
      'DELETE FROM invite_uses WHERE user_id = ?1',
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
      'DELETE FROM thread_people WHERE user_id = ?1 AND room_id IN (SELECT id FROM rooms)',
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
    // 남의 서비스 봇에 시켜 둔 일: 요청은 아래에서 지우니 실행도 멈춘 것으로 끝내요(그러지 않으면 기다리는 채로 남아요)
    // 바깥 서비스에서 부른 일은 까닭을 적지 않아요. 주인은 그가 여기 회원이었는지 모를 수 있어요
    db.prepare(`UPDATE svc_bot_runs SET state = 'cancelled', error = CASE kind WHEN 'ext' THEN '' ELSE 'asker_gone' END, ended_at = ?2 WHERE owner_id != ?1 AND state IN ('waiting_mac', 'running', 'needs_owner')
      AND inbox_id IN (SELECT id FROM svc_bot_inbox WHERE asker_id = ?1)`).run(userId, Date.parse(at));
    for (const sql of settings) db.prepare(sql).run(userId);
    leaveReports(db, userId, user);
    db.prepare(`UPDATE moderation_reports SET target_user_id = NULL, room_id = NULL, message_id = NULL, body_rev = NULL,
      excerpt = '', note = '', resolution_note = '', own_status = NULL, own_note = '', version = version + 1, updated_at = ?2 WHERE target_user_id = ?1`).run(userId, at);
    db.exec('DELETE FROM moderation_reports WHERE reporter_id IS NULL AND target_user_id IS NULL'); // 두 사람이 모두 떠나면 볼 사람도 처리할 것도 남지 않아요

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
    db.prepare(`UPDATE users SET email = '#deleted:' || id, name = '삭제된 계정', title = '', real_name = '', real_title = '', alias = '', show_name = 0, show_title = 0, show_email = 0, profile_open = NULL, status_text = '', key_replacement_proof = NULL, key_previous = NULL, recovery_rejected_at = NULL, recovery_rejects = 0,
      tone = NULL, photo = '', photo_v = 0, profile_v = profile_v + 1, login_hash = '', kdf_salt = '', kdf_n = 0, enc_private_key = '',
      enc_sign_key = '', status = 'deleted', is_admin = 0, must_change = 0, reset_at = NULL, reset_by = NULL,
      org_admin = 0, approval_by = '', org_admin_candidate = 0, directory_hidden = 0, org_only = 0 WHERE id = ?`).run(userId);
    // hangul-ok-end
    // 혼자 쓰던 회사의 설정과 워크스페이스 이름, 접속 기록, 다른 사람의 안내 줄에 적힌 이름(accountLeftovers.js)
    eraseLeftoversOf(db, { userId, email: user.email, spaces, at });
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

// 스레드에 낀 사람(원글을 쓴 사람, 답글을 단 사람, 원글·답글에서 불린 사람)을 적어 둬요. [스레드] 목록(server.js 의 MY_THREADS_DIRECT_SQL)이 답글 전체를 훑지 않고 바로 찾게 해요.
// user_id 0: @모두로 부른 스레드(방의 누구나). 번호만 적고, 답글이 달린 스레드만 있어요.
// 빼지는 않아요: 답글을 지우거나 고쳐서 멘션을 빼도 줄은 남고, 읽는 쪽이 지금도 맞는지 다시 봐요. 방을 지우면 그 방의 줄을, 계정을 지우면 그 사람의 줄을 지워요.
// 글을 넣는 곳이 여럿이라 트리거로 적어요. messages 표를 새로 만들어 옮기는 이전 코드를 넣으면 위 migrateRoomLatest 의 주의와 같아요(meta 의 thread_people_1 을 지우고 다시 부르기).
const metaOf = (a) => `CASE WHEN json_valid(${a}.meta) THEN ${a}.meta ELSE '{}' END`;
const calledIn = (a, thread) => `SELECT ${a}.room_id AS room_id, j.value AS user_id, ${thread} AS thread_id FROM json_each(${metaOf(a)}, '$.mentions') j WHERE j.type = 'integer'`;
const calledAll = (a) => `json_extract(${metaOf(a)}, '$.mentionAll') = 1`;
// 트리거 안의 OR IGNORE 는 바깥 문장의 규칙(INSERT OR ABORT, UPDATE OR FAIL …)이 이겨요. 그때도 글 넣기가 떨어지지 않게 이미 있는 줄은 스스로 빼요. DISTINCT: 한 글이 같은 사람을 두 번 부름
const notePeople = (select) => `INSERT OR IGNORE INTO thread_people (room_id, user_id, thread_id) SELECT DISTINCT n.room_id, n.user_id, n.thread_id FROM (${select}) n
        WHERE NOT EXISTS (SELECT 1 FROM thread_people p WHERE p.room_id = n.room_id AND p.user_id = n.user_id AND p.thread_id = n.thread_id)`;
function migrateThreadPeople(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS thread_people (
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      thread_id INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id, thread_id)
    ) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS thread_people_on_reply AFTER INSERT ON messages WHEN NEW.thread_id IS NOT NULL
    BEGIN
      ${notePeople('SELECT NEW.room_id AS room_id, NEW.author_id AS user_id, NEW.thread_id AS thread_id')};
      ${notePeople('SELECT t.room_id AS room_id, t.author_id AS user_id, t.id AS thread_id FROM messages t WHERE t.id = NEW.thread_id')};
      ${notePeople(calledIn('NEW', 'NEW.thread_id'))};
      ${notePeople(`SELECT t.room_id AS room_id, j.value AS user_id, t.id AS thread_id FROM messages t JOIN json_each(${metaOf('t')}, '$.mentions') j WHERE t.id = NEW.thread_id AND j.type = 'integer'`)};
      ${notePeople(`SELECT NEW.room_id AS room_id, 0 AS user_id, NEW.thread_id AS thread_id
        WHERE ${calledAll('NEW')} OR EXISTS (SELECT 1 FROM messages t WHERE t.id = NEW.thread_id AND ${calledAll('t')})`)};
    END;
    CREATE TRIGGER IF NOT EXISTS thread_people_on_edit AFTER UPDATE OF meta ON messages
      WHEN (json_type(${metaOf('NEW')}, '$.mentions') = 'array' OR ${calledAll('NEW')}) AND (NEW.thread_id IS NOT NULL OR EXISTS (SELECT 1 FROM messages x WHERE x.thread_id = NEW.id))
    BEGIN
      ${notePeople(calledIn('NEW', 'COALESCE(NEW.thread_id, NEW.id)'))};
      ${notePeople(`SELECT NEW.room_id AS room_id, 0 AS user_id, COALESCE(NEW.thread_id, NEW.id) AS thread_id WHERE ${calledAll('NEW')}`)};
    END`);
  if (db.prepare("SELECT 1 AS x FROM meta WHERE key = 'thread_people_1'").get()) {
    // 남은 줄 치우기: 이 표를 모르는 옛 서버로 되돌린 동안 지운 방, 지운 계정의 스레드에 새 답글이 와서 다시 적힌 줄
    db.exec("DELETE FROM thread_people WHERE room_id NOT IN (SELECT id FROM rooms) OR user_id IN (SELECT id FROM users WHERE status = 'deleted')");
    return;
  }
  // 한 번만: 이미 있는 글로 채워요(그 뒤의 글은 트리거가 받음)
  db.exec('BEGIN');
  try {
    const filled = db.prepare(`INSERT OR IGNORE INTO thread_people (room_id, user_id, thread_id)
      SELECT x.room_id, x.author_id, x.thread_id FROM messages x WHERE x.thread_id IS NOT NULL AND x.deleted = 0
      UNION SELECT t.room_id, t.author_id, t.id FROM messages t WHERE t.id IN (SELECT thread_id FROM messages WHERE thread_id IS NOT NULL)
      UNION SELECT x.room_id, j.value, COALESCE(x.thread_id, x.id) FROM messages x JOIN json_each(${metaOf('x')}, '$.mentions') j
        WHERE x.deleted = 0 AND j.type = 'integer' AND (x.thread_id IS NOT NULL OR EXISTS (SELECT 1 FROM messages y WHERE y.thread_id = x.id))
      UNION SELECT x.room_id, 0, COALESCE(x.thread_id, x.id) FROM messages x
        WHERE x.deleted = 0 AND ${calledAll('x')} AND (x.thread_id IS NOT NULL OR EXISTS (SELECT 1 FROM messages y WHERE y.thread_id = x.id))
      ORDER BY 1, 2, 3`).run().changes;
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('thread_people_1', String(filled));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// 방마다 글에 이름이 나온 사람(meta.people, app/core/people.mjs)과 그 사람이 나온 가장 새 원글 번호. 그 글을 볼 수 있는 사람에게만 지금 이름을 알려 주려고 적어요(server.js peopleOf·renamedWhereLeft).
// 위 thread_people 처럼 트리거로 적고 빼지는 않아요(방을 지우면 그 방의 줄을 지움). meta.people 은 이 표와 같은 판부터 생겨서, 이미 있는 글로 채울 것이 없어요.
// 두 문장으로 나눈 까닭: 트리거 안의 OR REPLACE 는 바깥 문장의 규칙이 이겨요(위 notePeople)
const namedNow = `SELECT j.value FROM json_each(${metaOf('NEW')}, '$.people') j WHERE j.type = 'integer'`;
// 판정 요청·판정 글은 가리키는 질문도 볼 수 있어야 보여요(server.js canRead). 그래서 둘 가운데 더 오래된 번호로 적어요
const namedRoot = `MIN(COALESCE(NEW.thread_id, NEW.id), CASE WHEN NEW.kind IN ('decision_request', 'decision')
          THEN COALESCE((SELECT COALESCE(x.thread_id, x.id) FROM messages x WHERE x.id = json_extract(${metaOf('NEW')}, '$.questionId')), NEW.id) ELSE NEW.id END)`;
const noteNamed = `UPDATE message_people SET root_id = ${namedRoot}
        WHERE room_id = NEW.room_id AND root_id < ${namedRoot} AND user_id IN (${namedNow});
      INSERT INTO message_people (room_id, user_id, root_id) SELECT DISTINCT NEW.room_id, n.value, ${namedRoot} FROM (${namedNow}) n
        WHERE NOT EXISTS (SELECT 1 FROM message_people p WHERE p.room_id = NEW.room_id AND p.user_id = n.value)`;
function migrateMessagePeople(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS message_people (
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      root_id INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS message_people_user ON message_people(user_id);
    CREATE TRIGGER IF NOT EXISTS message_people_on_add AFTER INSERT ON messages WHEN json_type(${metaOf('NEW')}, '$.people') = 'array'
    BEGIN ${noteNamed}; END;
    CREATE TRIGGER IF NOT EXISTS message_people_on_edit AFTER UPDATE OF meta ON messages WHEN json_type(${metaOf('NEW')}, '$.people') = 'array'
    BEGIN ${noteNamed}; END`);
  // 이 표를 모르는 옛 서버로 되돌린 동안 지운 방의 줄
  db.exec('DELETE FROM message_people WHERE room_id NOT IN (SELECT id FROM rooms)');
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
