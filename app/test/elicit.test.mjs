// MCP 입력 요청 폼(#19): 스키마 → 폼 칸, 화면의 값 → 스키마에 맞는 content, 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elicitFields, elicitContent, elicitWith, hideTyped, secretDraft, secretField } from '../electron/ai/elicit.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { slimPart } from '../electron/remoteAi.mjs';
import { questionAnswer } from '../src/lib/aiParts.js';

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string', title: '이름', minLength: 2 },
    email: { type: 'string', format: 'email' },
    count: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
    ratio: { type: 'number' },
    ok: { type: 'boolean', title: '동의', default: true },
    color: { type: 'string', enum: ['r', 'g'], enumNames: ['빨강', '초록'] },
    size: { type: 'string', oneOf: [{ const: 's', title: '작게' }, { const: 'l', title: '크게' }] },
    tags: { type: 'array', items: { anyOf: [{ const: 'a', title: '가' }, { const: 'b', title: '나' }] }, maxItems: 1 },
  },
  required: ['name', 'color'],
};

test('스키마 → 칸: 글·숫자·불리언·선택·여러 개 고르기, 기본값과 필수 표시', () => {
  const f = elicitFields(schema);
  assert.deepEqual(f.map((x) => [x.key, x.type, x.required]), [['name', 'string', true], ['email', 'string', false], ['count', 'integer', false], ['ratio', 'number', false], ['ok', 'boolean', false], ['color', 'select', true], ['size', 'select', false], ['tags', 'multi', false]]);
  assert.deepEqual(f.find((x) => x.key === 'color').options, [{ value: 'r', label: '빨강' }, { value: 'g', label: '초록' }]);
  assert.equal(f.find((x) => x.key === 'count').default, 2);
  assert.equal(f.find((x) => x.key === 'ok').default, true);
  assert.deepEqual(elicitFields({ type: 'object', properties: {} }), []); // 확인만 받는 폼
  assert.equal(elicitFields({ type: 'object', properties: { x: { type: 'object' } } }), null); // 모르는 칸이면 만들지 않음
  assert.equal(elicitFields({ type: 'array' }), null);
  assert.equal(elicitFields(null), null);
});

test('값 → content: 형식·범위·필수를 보고, 숫자 글은 숫자로, 빈 불리언은 거짓, 모르는 키는 버림', () => {
  const f = elicitFields(schema);
  assert.deepEqual(elicitContent(f, { name: '윤', color: 'r' }), { error: '‘이름’ 칸이 너무 짧아요.' });
  assert.deepEqual(elicitContent(f, { name: '윤시험' }), { error: '‘color’ 칸을 채워 주세요.' });
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(elicitContent(f, { name: '윤시험', color: 'x' }).error, /하나를 선택해/);
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', count: '9' }).error, /범위/);
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', count: '1.5' }).error, /정수/);
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', email: 'nope' }).error, /이메일/);
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(elicitContent(f, { name: '윤시험', color: 'r', tags: ['a', 'b'] }).error, /선택한 수/);
  assert.deepEqual(elicitContent(f, { name: '윤시험', color: 'g', count: '3', ratio: '0.5', size: 's', tags: ['b'], extra: 'x' }).content, { name: '윤시험', count: 3, ratio: 0.5, ok: false, color: 'g', size: 's', tags: ['b'] });
});

test('연결: Claude onElicitation·Codex 폼 요청이 화면 폼으로, 메인은 사람이 누른 보내기만 받고 스키마로 다시 확인', () => {
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /options\.onElicitation = async \(req, opts\) =>/);
  const codex = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(codex, /const r = await elicitWith\(elicit, \{ serverName: params\.serverName, message: params\.message, mode: 'form', requestedSchema: params\.requestedSchema \}, \{ signal: ports\.signal \}, feed\);/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(pending\.item\.form\) \{/);
  assert.match(main, /if \(!pressed\) throw localError\(t\('main\.app\.sendingNeedsDirectButton'/);
  assert.match(main, /const checked = elicitContent\(pending\.item\.fields, answer\.content\);/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /approval && !approval\.choice && !approval\.form &&/);
});

// 13번 검토 1: 폼의 답은 질문 카드로 대화 기록·폰에 남아요. 비밀을 묻는 칸은 값이 어떤 모양이든 남기지 않고, 에이전트에 보내는 값은 그대로예요.
const oneField = (key, title, more = {}) => ({ type: 'object', properties: { [key]: { type: 'string', ...(title ? { title } : {}), ...more } } });
// 조각의 번호는 무작위(UUID)라 '123'·'abc' 같은 짧은 값이 우연히 들어 있을 수 있어요: 번호를 뺀 글에서 찾아요
const noId = (part, ...more) => JSON.stringify([part, ...more]).replaceAll(part.id, '');
async function kept(schema, content, message = '로그인') {
  const feed = liveFeed();
  const r = await elicitWith(async () => ({ action: 'accept', content }), { serverName: 'x', message, requestedSchema: schema }, {}, feed);
  assert.deepEqual(r.content, content, '보내는 값은 바뀌지 않아요');
  const part = feed.parts()[0];
  return { answers: slimPart(part).answers, all: noId(part, slimPart(part)) };
}
test('비밀을 묻는 칸의 값은 어떤 모양이든 기록과 폰 조각에 남지 않아요(이름의 빈칸·문장부호·붙여 쓰기도)', async () => {
  const cases = [
    ['password', 'Password', 'correct-horse-battery-staple'], ['password', 'Password', '$ecret123!Xy'], ['password', '비밀번호', 'Ab12(cd)34!'], ['password', 'Password', '#Kd93!mmQ2'],
    ['password', 'Password', 'sunflower'], ['password', 'Password', '@dmin2026!'], ['password', 'Password', 'my.summer.house'], ['password', 'Password (required)', 'Tr0ub4dor&3'],
    ['password', 'Password', 'Tr0ub4dor&3'], ['value', 'Enter your GitHub token', 'a1b2c3d4e5f6'], ['value', 'Password:', 'Tr0ub4dor&3'], ['otp', 'OTP', '493021'], ['pin', 'PIN', '4821'],
    ['password', '', 'changeme'], ['field1', '비밀번호', 'abcd1234!'], ['field1', '비밀 번호', 'abcd1234!'], ['passcode', '암호', 'abcd1234'], ['tok', '토큰', 'abcdef12'], ['key', 'API key', 'short'],
    ['apiKey', '', 'abcd'], ['api_key', '', 'abcd'], ['v', 'API 키', 'abcd'], ['client_secret', '', 'myvalue99'], ['a', '인증번호', '493021'], ['a', '인증 번호:', '493021'], ['code', 'Verification code', '493021'],
    ['v', 'PIN번호', '4821'], ['userPin', '', '4821'], ['v', '카드 번호', '4242424242424242'], ['card', 'Card number', '4242424242424242'], ['cvc', '', '123'], ['v', 'CVV2', '123'], ['ssn', '주민등록번호', '900101-1234567'],
    ['pass', 'Passphrase', 'my dog is blue'], ['userPassword', '', 'abc'], ['DB_PASSWORD', '', 'abc'], ['password', 'Password', 'line1\nline2'], ['v', 'Pass​word', 'abcd'],
  ];
  for (const [key, title, value] of cases) {
    const got = await kept(oneField(key, title), { [key]: value });
    assert.equal(got.answers[key], '••••••', `${key} / ${title}`);
    assert.ok(!got.all.includes(JSON.stringify(value).slice(1, -1)), `${key} / ${title}`);
  }
  assert.equal((await kept(oneField('v', '값', { format: 'password' }), { v: 'sunflower' })).answers.v, '••••••', '형식이 비밀번호');
  assert.equal((await kept(oneField('v', '값', { description: '메일로 받은 인증 코드를 적어 주세요' }), { v: '493021' })).answers.v, '••••••', '설명');
  assert.equal((await kept(oneField('value'), { value: 'sunflower' }, 'Enter your database password')).answers.value, '••••••', '칸이 하나면 요청의 글이 질문');
  assert.equal((await kept({ type: 'object', properties: { pin: { type: 'integer' } } }, { pin: 4821 })).answers.pin, '••••••', '숫자 칸');
});
test('비밀이 아닌 칸은 답이 그대로 보이고, 고르기·여러 개 고르기·글에 섞인 토큰은 가려요', async () => {
  for (const [key, title, value] of [['shipping', 'Shipping address', '서울'], ['pinned', 'Pinned items', '3'], ['name', '이름', '윤시험'], ['branch', '브랜치', 'feat/x'], ['secretary', '', 'Kim'], ['encrypt', '암호화 방식', 'AES'], ['keyboard', 'Keyboard', 'ko'], ['spinner', '', 'on'], ['cardNote', '', '메모'], ['color', '', '#fff']]) {
    assert.equal((await kept(oneField(key, title), { [key]: value })).answers[key], value, key);
  }
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const items = { enum: [token, 'b'] };
  const got = await kept({ type: 'object', properties: { one: { type: 'string', ...items }, many: { type: 'array', items }, note: { type: 'string' } } }, { one: token, many: [token, 'b'], note: `키는 ${token}` });
  assert.deepEqual(got.answers, { one: '••••••', many: ['••••••', 'b'], note: '키는 ••••••' });
  assert.ok(!got.all.includes(token), '보기 목록에도 남지 않아요');
});

// 14번 검토: 놓친 이름과 지나치게 가린 이름
test('일회용 코드·계좌·신분증 번호·서비스 키도 기록에 남지 않고, 제목이 코드·번호·값뿐이면 요청의 글도 봐요', async () => {
  const names = ['6-digit code', '6자리 코드', '숫자 코드', 'Authenticator code', '로그인 코드', '비밀 값', '비밀값', '비밀', 'Passkey', '보안 질문 답', '서비스 키', 'Service key', 'SSH key', 'OpenAI key', 'OpenAI 키', 'Linear key',
    '2FA', '계좌번호', '계좌 번호', 'Bank account number', 'IBAN', '여권번호', 'Passport number', '운전면허번호', '초대 코드', 'GitHub PAT', '비밀번호 필수', '비밀번호 (최대 20자)', 'Password (max length 20)', 'Password and user name', '최대한 긴 비밀번호', 'Secret ID'];
  for (const x of names) assert.equal((await kept(oneField('a1', x), { a1: 'blue-horse' })).answers.a1, '••••••', x);
  for (const [title, message] of [['Code', 'Enter the 6-digit code we sent to your phone'], ['코드', '이메일로 보낸 6자리 숫자를 입력하세요'], ['번호', '문자로 받은 번호를 입력하세요'], ['Value', 'Paste your GitHub token'], ['답', '비밀번호를 입력해 주세요']]) {
    assert.equal((await kept(oneField('a1', title), { a1: '493021' }, message)).answers.a1, '••••••', `${title} / ${message}`);
  }
  const two = { type: 'object', properties: { id: { type: 'string', title: '아이디' }, code: { type: 'string', title: 'Code' } } };
  assert.deepEqual((await kept(two, { id: 'kim', code: '493021' }, 'Enter the code we sent to your phone')).answers, { id: 'kim', code: '••••••' }, '칸이 여럿이어도 코드 칸은 글을 봐요');
  assert.equal((await kept(oneField('a1', 'Note'), { a1: `lin_api_${'aB3d'.repeat(8)}` })).answers.a1, '••••••', '값의 모양(Linear)');
});
// 15번 검토: 파일·주소 칸, "note" 가 붙은 이름, 제목이 평범하고 글이 코드·토큰을 묻는 폼
test('비밀이 든 파일·주소 칸과, 제목이 평범하고 글이 코드·토큰을 묻는 칸도 기록에 남지 않아요', async () => {
  const cases = [
    ...['Credentials file', 'Private key file', 'Paste your credentials file', 'Secret URL', 'Webhook secret URL', 'API key (note: admin only)', 'API key. Note: keep it safe', 'Token is required', '토큰 위치', 'Code from email', '이메일 코드', '문자 인증'].map((x) => [x]),
    ['Linear', 'Connect', 'Your API key. Note: keep it safe'], ['Value', 'Paste your credentials file'], ['Value', 'The access token is required'], ['Value', 'Paste the token issued by GitHub'],
    ['Verification', 'Enter the code we sent to your email'], ['인증', '문자로 보낸 숫자를 입력하세요'], ['SMS', 'Enter the code we sent'], ['Code', 'We texted a code to your phone'], ['Enter code', 'Check your email for a code'], ['Code', '메일을 확인해 주세요'],
  ];
  for (const [title, message, description] of cases) assert.equal((await kept(oneField('a1', title, description ? { description } : {}), { a1: 'blue-horse' }, message)).answers.a1, '••••••', `${title} / ${message}`);
});
// 16번 검토: 보통 이름 53개는 보이고, 놓치던 이름과 폼은 가려요
test('보통 칸의 답은 그대로 보이고, 접속 코드·서비스 계정 키·JWT 와 "확인" 칸에 적는 코드는 기록에 남지 않아요', async () => {
  const plain = ['Max tokens', 'Pass rate', 'Signing date', 'Repository', 'Country code', 'Postal code', 'Zip code', 'Error code', 'Language code', 'Status code', 'Currency code', '코드 리뷰어', '바코드', 'Branch name', 'Title', 'Issue title', 'Key', 'Keyboard layout', 'Secretary', 'Tokenizer', 'Token budget', 'Token usage', 'Tokens per minute', 'Cost per token', 'Token price', 'Cache key', 'Primary key', 'Session name', 'Session length', 'API key count', 'Password manager', '비밀 채널 이름', '암호화 방식', '토큰 예산', '인증 방식', '인증서 이름', 'Verification method', 'Compass', 'Bypass reason', 'Passenger', 'Pass/fail', 'Pinned', 'Spin', 'Access level', 'Private repo?', 'Credentials provider', 'Seed', 'Deploy key name', 'Sign-in method', 'Security question', 'Backup schedule', 'Recovery email', '확인 메시지'];
  assert.equal(plain.length, 53);
  for (const x of [...plain, '토큰 사용량', '토큰 한도', '분당 토큰', 'Pass or fail', 'Boarding pass', 'JWT issuer', 'Password manager', 'Token owner', 'Number of pins', '계정 키워드']) assert.equal((await kept(oneField('a1', x), { a1: 'plain' }, 'Fill in')).answers.a1, 'plain', x);
  const cases = [
    ...['Service account key', 'Service account key file', '서비스 계정 키', 'Access code', 'Unlock code', '접속 코드', '출입 코드', '입장 코드', 'PINs', 'Pincode', 'JWT', 'Session cookie', '세션 쿠키', 'Mnemonic', 'One token per line', 'Password usage and password', 'status 토큰', '비밀번호 관리자', '비밀번호 - 관리자', '인증번호 관리자', 'Password of the manager', 'Password of account manager', 'Password of the owner', 'DB PWDs', '계정 키'].map((x) => [x, 'Fill in']),
    ['코드', '카카오톡으로 온 코드를 적어 주세요'], ['코드', '휴대폰에 온 숫자 여섯 자를 적어 주세요'], ['Confirm', 'Enter the code we sent to your email'], ['Verify', 'Type the code from your phone'], ['확인', '문자로 받은 숫자를 적어 주세요'],
  ];
  for (const [title, message] of cases) assert.equal((await kept(oneField('a1', title), { a1: 'blue-42' }, message)).answers.a1, '••••••', `${title} / ${message}`);
});
test('비밀의 수·이름·정책을 묻는 칸과, 글에만 비밀 말이 있는 칸은 답이 보여요', async () => {
  for (const x of ['Max tokens', 'max_tokens', 'Token count', '토큰 수', '최대 토큰 수', 'Pass rate', 'Signing date', 'Signing bonus', 'Password policy', 'Password length', '비밀번호 정책', 'Token type', '토큰 이름', 'Secret name', 'Access key ID', 'Pin color', 'Boarding pass', 'Client keynote', 'OTP 사용 여부', '2FA enabled?', 'Country code', 'Pat', 'Tokenizer', 'Tokenization method', 'clientKeynote', 'API keyboard', 'Token path', 'Secret file name']) {
    assert.equal((await kept(oneField('a1', x), { a1: 'plain' })).answers.a1, 'plain', x);
  }
  assert.equal((await kept(oneField('repo', 'Repository'), { repo: 'acme/web' }, 'Which repository should the token access?')).answers.repo, 'acme/web');
  assert.equal((await kept(oneField('user', '사용자 이름'), { user: 'kim' }, '비밀번호를 바꿀 사용자 이름을 알려 주세요')).answers.user, 'kim');
  assert.equal((await kept(oneField('code', 'Code'), { code: 'KR' }, 'Pick a country')).answers.code, 'KR');
});
test('고르기 칸도 이름이 비밀이면 고른 값을 가리고, 가린 보기는 몇째인지로 구분돼 하나만 고른 것으로 보여요', async () => {
  const token = (x) => `ghp_${x.repeat(9)}`;
  const items = { enum: ['ab12-cd34', 'ef56-gh78'] };
  const schema = { type: 'object', properties: { pin: { type: 'string', title: 'PIN', enum: ['1234', '5678'] }, codes: { type: 'array', title: 'Recovery codes', items }, who: { type: 'string', title: '계정', enum: [token('a1B2'), token('c3D4')] }, kind: { type: 'string', title: 'Token type', enum: ['classic', 'fine'] } } };
  const feed = liveFeed();
  const content = { pin: '5678', codes: ['ab12-cd34'], who: token('a1B2'), kind: 'fine' };
  await elicitWith(async () => ({ action: 'accept', content }), { serverName: 'x', message: '고르기', requestedSchema: schema }, {}, feed);
  const part = slimPart(feed.parts()[0]);
  assert.deepEqual(part.answers, { pin: '•••••• 2', codes: ['•••••• 1'], who: '•••••• 1', kind: 'fine' });
  assert.deepEqual(part.questions.map((q) => q.options.map((o) => o.label)), [['•••••• 1', '•••••• 2'], ['•••••• 1', '•••••• 2'], ['•••••• 1', '•••••• 2'], ['classic', 'fine']]);
  for (const q of part.questions) assert.equal(questionAnswer(q, part.answers[q.id]).picked.length, 1, q.id);
  for (const x of ['1234', '5678', 'ab12', 'ghp_']) assert.ok(!noId(feed.parts()[0], part).includes(x), x);
});
test('화면에서 점으로 가리는 칸: 비밀번호·토큰·키를 적는 글자 칸만', () => {
  const at = (label, more = {}) => secretField({ key: 'a1', label, type: 'string', ...more });
  for (const x of ['Password', '비밀번호', '새 비밀번호', 'Password (max 20 chars)', 'GitHub token', 'API key', 'API 키', 'PIN', '비밀 값', 'Client secret', 'Recovery phrase']) assert.equal(at(x), true, x);
  for (const x of ['Title', 'Max tokens', 'Token count', 'Password length', 'Password policy', 'Token name', 'Token type', 'Key path', 'Access key ID', 'Token expiry date', '토큰 이름', '비밀번호 정책', '6-digit code', '인증번호', 'OTP', 'One-time password', '일회용 비밀번호', '카드 번호', '계좌번호']) assert.equal(at(x), false, x);
  assert.equal(at('값', { format: 'password' }), true);
  assert.equal(at('값', { desc: 'Your GitHub token' }), false, '설명은 보지 않아요');
  assert.equal(secretField({ key: 'api_key', label: 'api_key', type: 'string' }), true);
  assert.equal(secretField({ key: 'token', label: 'Token name', type: 'string' }), false, '제목이 먼저');
  assert.equal(secretField({ key: 'pin', label: 'PIN', type: 'integer' }), false);
  assert.equal(secretField({ key: 'pin', label: 'PIN', type: 'select', options: [] }), false);
  const long = 'x'.repeat(30000);
  assert.equal(elicitContent([{ key: 'k', label: 'k', type: 'string' }], { k: long }).content.k, long, '긴 값도 잘리지 않아요');
  assert.match(elicitContent([{ key: 'k', label: 'k', type: 'string' }], { k: 'x'.repeat(100001) }).error, /길어요/);
});

// ---------- 에이전트가 물은 질문(AskUserQuestion·Codex 질문·ACP 질문)에 직접 쓴 비밀 값: 카드에는 가려서 남아요
const asked = (question, said, { header = '', options = [{ label: '환경 변수' }, { label: '지금 입력' }], multi = false } = {}) => {
  const feed = liveFeed();
  const card = feed.question('ask:1', { questions: [{ id: question, header, question, options, multiSelect: multi }] });
  feed.toolDone(card, { status: 'done', answers: { [question]: said } });
  const part = slimPart(feed.parts()[0]);
  assert.equal(part.state, 'answered');
  return part.answers[question];
};
test('질문 카드에 직접 쓴 토큰과 비밀번호는 기록과 폰 조각에 남지 않아요', () => {
  const token = `ghp_${'a1B2'.repeat(9)}`;
  assert.equal(asked('어떻게 연결할까요?', token), '••••••', '형식이 분명한 값은 무엇을 물었든 가려요');
  assert.equal(asked('어떻게 연결할까요?', `토큰은 ${token} 예요`), '토큰은 •••••• 예요', '둘레의 글은 남아요');
  for (const [q, more] of [['GitHub 토큰을 알려 주세요'], ['비밀번호는 무엇인가요?'], ['관리자 비밀번호를 입력해 주세요.'], ['What is your API key?'], ['Please paste the access token here'], ['Enter your database password:'], ['어떤 값인가요?', { header: 'API 키' }]]) {
    for (const v of ['hunter2', 'sunflower', '$ecret123!Xy']) assert.equal(asked(q, v, more), '••••••', `${q} / ${v}`);
  }
});
test('고른 보기와 비밀이 아닌 답은 그대로 보여요', () => {
  assert.equal(asked('GitHub 토큰을 알려 주세요', '환경 변수'), '환경 변수');
  assert.equal(asked('비밀번호를 알려 주세요', 'x1', { options: [{ label: 'x1' }] }), 'x1', '고른 보기는 이름 그대로라 카드가 고른 줄을 찾아요');
  assert.equal(asked('토큰을 적어 주세요', 'a,b', { options: [{ label: 'a' }, { label: 'b' }], multi: true }), 'a,b');
  assert.deepEqual(asked('토큰을 적어 주세요', ['a', 'zzz'], { options: [{ label: 'a' }], multi: true }), ['a', '••••••']);
  for (const [q, v] of [['GitHub 토큰을 알려 주세요', '환경 변수에 넣어 뒀어요'], ['어떤 인증을 쓸까요? (토큰/세션)', 'PASETO'], ['토큰이 접근할 저장소를 알려 주세요', 'acme/web'], ['Which repository should the token access?', 'acme/web'],
    ['비밀번호를 바꿀 사용자 이름을 알려 주세요', 'kim'], ['What is the token limit?', '4096'], ['파일 이름을 알려 주세요', 'auth.mjs'], ['What is the project name?', 'web']]) assert.equal(asked(q, v), v, `${q} / ${v}`);
});
// 재검토(4dbf5337b): 제목이나 비밀 낱말만 보고 가리면 무엇을 정했는지 사라져요. 질문이 그 값을 적어 달라는 것일 때만 가려요. [질문, 답, 제목?]
const SHOWN = {
  ko: [
    ['유효 기간은 얼마로 할까요?', '30일', '토큰'], ['어떤 방식으로 해시할까요?', 'argon2id', '비밀번호'], ['최소 길이는 몇 글자로 할까요?', '12', '비밀번호'], ['토큰은 무엇으로 만들까요?', 'JWT', '토큰'],
    ['토큰을 넣어 둘 파일을 알려 주세요', '.env'], ['토큰 종류를 알려 주세요', 'JWT'], ['토큰 이름을 적어 주세요', 'deploy-bot'], ['비밀번호 길이를 알려 주세요', '12'], ['비밀번호 변경 주기를 정해 주세요', '90일'],
    ['토큰 권한 범위를 정해 주세요', 'repo:read'], ['토큰 저장 자리를 알려 주세요', 'Keychain'], ['토큰을 보내 줄 헤더는 무엇인가요?', 'X-Auth'], ['비밀번호를 어디에 저장할까요?', 'Vault'], ['암호화 방식을 정해 주세요', 'AES'],
    ['최대 토큰을 입력해 주세요', '4096'], ['정렬 키를 알려 주세요', 'created_at'], ['버튼 문구를 정해 주세요', '시작'], ['DB 비밀번호가 필요해요. 어떻게 할까요?', '나중에 설정'],
    ['GitHub 토큰을 알려 주세요', '없음'], ['API 키를 알려 주세요. 없으면 건너뛰어요', '건너뛰기'], ['비밀번호를 알려 주세요', '아니요'], ['비밀번호를 알려 주세요', '환경 변수에 넣어 뒀어요'], ['비밀번호를 알려 주세요', '1Password에 있어요'],
    ['비밀번호 입력 방식을 정해 주세요', '생체 인증'], ['비밀번호를 어떻게 설정할까요?', '환경 변수로'], ['비밀번호를 어떻게 설정할까요?', '무작위로'], ['비밀번호는 어떤 걸로 할까요?', '지금 것 그대로'], ['비밀번호 해시는 어떻게 설정할까요?', 'argon2id'],
    ['암호는 무엇으로 할까요?', 'AES-256', '암호화 방식'], ['어떤 암호를 쓸까요?', 'AES-256-GCM', '암호화'], ['비밀번호:', '12자 이상', '비밀번호 규칙'], ['인증 코드는 몇 자리로 할까요?', '6'], ['비밀번호를 말씀해 주세요', '환경 변수에 넣어 뒀어요'],
    ['간격 토큰 값을 알려 주세요', '8px'], ['디자인 토큰을 알려 주세요', 'space-4'], ['버튼에 쓸 색 토큰을 적어 주세요', 'blue-500'], ['사용할 비밀번호가 있나요?', '네, 있어요'], ['쓰는 API 키가 있나요?', '나중에 줄게요'], ['비밀번호 규칙이 있나요?', '12자이상'],
    ['관리자 토큰이 있어야 해요. 어떤 방식으로 발급할까요?', 'OIDC'], ['토큰을 받을 수 있는 주소가 있나요?', 'api2.example'], ['전화번호 뒤 네 자리를 알려 주세요', '1234'],
    // 정함 186: 묻는 문장을 넓혀도 기간·개수·이름·위치·종류와, 비밀이 아닌 코드·번호는 그대로
    ['토큰 만료 기간은 몇 초로 할까요?', '3600'], ['토큰 유효 기간을 알려 주세요', '7일'], ['토큰 종류를 알려 주세요', 'JWT'], ['어떤 토큰을 쓸까요?', 'JWT'], ['토큰은 무엇으로 할까요?', 'JWT'],
    ['어떤 종류의 토큰을 쓸까요?', 'oauth2-pkce'], ['토큰 이름은 무엇으로 할까요?', 'deploy-bot-2'], ['API 키 이름으로 무엇을 쓸까요?', 'deploy-bot-2'], ['API 키를 몇 개 만들까요?', '1200'], ['어떤 값으로 설정할까요?', '3600', '토큰 만료 시간'],
    ['무엇을 쓸까요?', 'JWT', '토큰'], ['무엇을 쓸까요?', '3600', '토큰 만료 시간'], ['비밀번호 해시로 무엇을 쓸까요?', 'argon2id'], ['비밀번호를 저장할 위치로 어떤 것을 쓸까요?', 'Vault'], ['어떤 API 키를 쓸까요?', 'OPENAI_API_KEY_PROD'],
    ['어떤 API 키를 쓸까요?', '운영용 키로 해 주세요'], ['어떤 SSH 키를 쓸까요?', 'id_ed25519'], ['웹훅 시크릿은 무엇으로 할까요?', '무작위로 만들어 주세요'], ['오류 코드를 알려 주세요', 'E1023'], ['메일로 온 PR 번호를 알려 주세요', '1234'],
    ['화면에 뜬 오류 코드를 알려 주세요', 'E10234'], ['어떤 코드를 고칠까요?', 'auth2.mjs'], ['이메일 문구를 정해 주세요', 'Hello123'], ['이메일을 보낸 뒤 어떤 값을 쓸까요?', 'sent2024'], ['접속 문자열은 어디에 둘까요?', '.env'],
    ['어떤 정렬 키를 쓸까요?', 'created_at2'], ['캐시 키로 무엇을 쓸까요?', 'user_id_v2'], ['데이터베이스 접속 문자열을 알려 주세요', '환경 변수에 있어요'], ['비밀번호를 알려 주세요', 'DB_PASSWORD'], ['쓸 API 키가 있나요?', 'nope'],
    ['토큰은 무엇으로 할까요?', 'uuid-v4'],
    ['비밀번호를 무엇으로 할까요?', '랜덤'], ['비밀번호를 무엇으로 할까요?', '임의로'], ['비밀번호를 알려 주세요', '1password'], ['토큰을 직접 입력할까요, 환경 변수에서 읽을까요?', '직접 입력'], ['토큰이 있나요?', '네, OPENAI_API_KEY 써 주세요'],
    ['비밀번호를 어떻게 저장할까요?', 'argon2id 써 주세요'], ['PAT 을 알려 주세요', 'gh auth token 으로 읽어 주세요'],
  ],
  en: [
    ['Which auth method should we use?', 'OAuth', 'Auth token'], ['Which hashing algorithm for passwords?', 'argon2id', 'Password'], ['How long should tokens last?', '30d', 'Token'], ['What password length should we require?', '12', 'Password'],
    ['What token type should we use?', 'JWT'], ['What should the token lifetime be?', '30d'], ['What is the token name?', 'deploy-bot'], ['What is the name of the token file?', '.env'], ['Where should I paste the token?', '.env'],
    ['Please provide the token budget.', '200k'], ['What is the max token count?', '4096'], ['What is the primary key?', 'user_id'], ['Tell me which password manager you use.', '1Password'], ['Should I share the token with the team?', 'nope'],
    ['What is your API key?', 'skip'], ['What is your API key?', 'n/a'], ['What is the password?', 'none'], ['What is the password?', 'I already stored it in the env file'],
    ['What should the token be called?', 'deploy-bot', 'Token'], ['What error code did you get?', 'E1023'], ['What would you like the file name to be?', 'plan2.txt'], ['What token type did you get?', 'JWT'],
    ['Please provide the design token.', 'space-4'], ['What is the spacing token?', '8px'], ['The endpoint requires a token. Which header carries it?', 'X-Auth2'], ['Which endpoints need a token?', '/api/users'],
    ['What kind of token should we use?', 'JWT'], ['Which token should I use?', 'JWT'], ['Which API key should I use?', 'OPENAI_API_KEY_PROD'], ['Which API key should I use?', 'the staging one'], ['Which SSH key should I use?', 'id_ed25519'],
    ['How long should the token last, in seconds?', '3600'], ['What should the token TTL be?', '3600'], ['Do you have an API key naming rule?', 'team-env-1'], ['Do you have a token limit in mind?', '4096'], ['Which token type should I use?', 'oauth2-pkce'],
    ['Which one should I use?', 'JWT', 'Auth token'], ['Which one should I use?', '3600', 'Token lifetime'], ['What code should I put in the email template?', 'WELCOME10'], ['What HTTP code did you get?', '40312'], ['What code style should I use?', 'prettier3'],
    ['What should I use?', 'v2-large', 'Model'], ['What number should I put in the email?', '12345'], ['Do you have an API key I can use?', 'yes'], ['Where is the connection string?', '.env.local2'], ['Which secret store should I use?', 'vault2-prod'],
    ['What is the code in your repo?', 'abc1234'], ['Paste a token or choose OAuth.', 'OAuth'], ['Paste a token or choose OAuth.', 'use OAuth'], ['Do you have an API key I can use?', 'Yes, use env'], ['Which token should I use?', 'use the staging one'],
  ],
};
const COVERED = {
  ko: [
    ['사용할 비밀번호를 정해 주세요', 'hunter2'], ['관리자 비밀번호는요?', 'hunter2'], ['비밀번호 알려줘', 'hunter2'], ['비밀번호를 주세요', 'hunter2'], ['어떤 비밀번호를 쓸까요?', 'hunter2'], ['새 비밀번호를 무엇으로 할까요?', 'hunter2'],
    ['토큰을 여기에 붙여넣어 주세요', 'abcd1234'], ['비밀번호를 다시 입력해 주세요', 'hunter2'], ['사용할 토큰 값은?', 'abcd1234'], ['API 키가 어떻게 되나요?', 'abc-1'], ['인증번호 6자리를 입력해 주세요', '482913'],
    ['값을 적어 주세요', 'hunter2', 'DB 비밀번호'], ['DB 비밀번호가 필요해요. 알려 주세요.', 'hunter2'], ['비밀번호를 알려 주세요', '붉은 말 12마리'], ['암호 문구를 적어 주세요', 'correct horse battery staple'], ['비밀번호를 알려 주세요', '비밀번호는 hunter2'],
    ['비밀번호를 알려 주세요', 'hunter2 입니다'], ['비밀번호 입력', 'hunter2'], ['관리자 비밀번호 입력', 'hunter2'], ['OTP 입력', '482913'], ['비밀번호를 말씀해 주세요', 'hunter2'], ['OTP 6자리를 입력해 주세요', '482913'], ['시크릿 키 값을 적어 주세요', 'abcd1234'],
    ['비밀번호를 어떻게 설정할까요?', 'hunter2'], ['비밀번호는 어떤 걸로 할까요?', 'hunter2'], ['비밀번호를 알려 주세요', 'hunter2 로 해 주세요'], ['토큰을 알려 주세요', '토큰은 abcd1234'],
    ['OTP 여섯 자리를 알려 주세요', '493021'], ['인증 코드 여섯 자리 숫자를 입력해 주세요', '493021'], ['사용할 비밀번호가 있나요?', 'zxcv!234'], ['로그인하려면 비밀번호가 있어야 해요. 무엇인가요?', 'zxcv!234'], ['서버에 접속할 비밀번호를 받을 수 있을까요?', 'zxcv!234'],
    // 정함 186: 이름과 조사 사이의 빈칸, 문자·메일로 온 코드, "어떤 API 키를 쓸까요", 제목만 비밀인 질문, 접속 문자열
    ['OPENAI_API_KEY 를 알려 주세요', 'Tiger2024x'], ['이메일로 온 코드를 알려 주세요', '483920'], ['어떤 API 키를 쓸까요?', 'abc123def'], ['새 비밀번호로 무엇을 쓸까요?', 'hunter2'], ['웹훅 시크릿은 무엇으로 할까요?', 'sunflower'],
    ['데이터베이스 접속 문자열을 알려 주세요', 'Server=db1;User=app'], ['어떤 값으로 설정할까요?', 'hunter2', 'DB 비밀번호'], ['무엇을 쓸까요?', 'Tiger2024x', 'API 키'], ['GITHUB_TOKEN 값을 알려 주세요', 'abcd1234'], ['OPENAI_API_KEY 는 무엇인가요?', 'Tiger2024x'],
    ['문자로 온 번호를 입력해 주세요', '483920'], ['휴대폰으로 받은 여섯 자리 숫자를 알려 주세요', '483920'], ['메일로 인증 메일을 보냈어요. 코드를 적어 주세요', '483920'], ['인증 앱에 표시된 코드를 알려 주세요', '483 920'], ['이메일로 온 코드를 알려 주세요', '코드는 483920'],
    ['비밀번호로 뭘 쓸까요?', 'hunter2'], ['API 키는 무엇으로 할까요?', 'Tiger2024x'], ['연결 문자열이 뭐예요?', 'Server=db1'], ['어떤 값을 쓸까요?', 'sunflower', '비밀번호'], ['무엇으로 할까요?', 'hunter2', 'DB 비밀번호'],
    ['어떤 토큰으로 로그인할까요?', 'abc123def'], ['어느 API 키를 쓸까요?', 'abc123def'], ['어떤 비밀번호를 사용하면 될까요?', 'hunter2'],
    // 말에 섞인 값과, 값을 적는 것이 고를 길의 하나인 질문
    ['토큰이 있나요?', '네, abc123def456'], ['API 키가 있으신가요?', '있어요: abc123def456'], ['비밀번호를 알려 주세요', 'qwer1234 쓰면 됩니다'], ['비밀번호를 알려 주세요', '그냥 qwer1234 써 주세요'], ['토큰을 직접 입력할까요, 환경 변수에서 읽을까요?', 'abc123def456'],
    ['비밀번호를 입력하시겠습니까, 아니면 건너뛸까요?', 'Tiger2024x'], ['PAT 을 알려 주세요', 'abc123def456'],
    ['비밀번호를 알려 주세요', 'Tiger2024x 를 써 주세요'], ['비밀번호를 알려 주세요', 'Tiger2024x 로 넣어 주세요'],
  ],
  en: [
    ['What password should I use?', 'hunter2'], ['Could you tell me the password?', 'hunter2'], ['Which password should I use for the admin user?', 'hunter2'], ['What should the admin password be?', 'hunter2'], ['Password?', 'hunter2'],
    ['I need your GitHub token to continue. Can you paste it?', 'abcd1234'], ['Please enter your database password to continue', 'hunter2'], ['What is the database password for staging?', 'hunter2'], ['What is the verification code we sent?', '482913'],
    ['The build failed. Please paste the deploy token here.', 'abcd1234'], ['Please send me your API key', 'abcd1234'], ['What is it?', 'hunter2', 'DB password'], ['What is the passphrase?', 'correct horse battery staple'], ['Enter the SSH key passphrase:', 'open sesame'],
    ['What verification code did you receive?', '482913'], ['What would you like the password to be?', 'hunter2'], ['Enter the token', 'the token is abcd1234'],
    ['The deploy needs a token. Can you provide one?', 'abc-def-123'],
    ['Enter the OTP sent to your phone', '483920'], ['Enter the code we emailed you', '483920'], ['What code did you receive by SMS?', '483920'], ['Which API key should I use?', 'Tiger2024x'], ['Do you have an API key I can use?', 'Tiger2024x'],
    ['What is the connection string?', 'Server=db1;User=app'], ['Which one should I use?', 'Tiger2024x', 'Auth token'], ['Enter the 6-digit code we texted you', '483 920'], ["What's the code from your authenticator app?", '483920'], ['We sent a code to your email. What is the code?', 'the code is 483920'],
    ['What code was sent to your phone?', '483920'], ['Which token should I use?', 'abc123def'], ['Do you have a password for the staging server?', 'zxcv!234'], ['What should I use?', 'hunter2', 'DB password'], ['What should I use?', 'Tiger2024x', 'API key'],
    ['Paste the connection string here', 'Server=db1'], ['Enter the password on the login page', 'hunter2'],
    ['Which API key should I use?', 'use abc123def'], ['Do you have an API key I can use?', 'Yes, abc123def456'], ["What's the database password?", 'use bluewhale77 please'], ['Paste a token or choose OAuth.', 'abc123def456'],
    ["Which API key should I use?", "Here it is: Tiger2024x"], ["Do you have an API key I can use?", "here is Tiger2024x"], ["Which API key should I use?", "Here's Tiger2024x"], ['Which API key should I use?', 'here: abc123def'],
  ],
};
for (const lang of ['ko', 'en']) {
  test(`값이 아닌 것을 묻거나 값이 아닌 답은 그대로 보여요(${lang})`, () => {
    for (const [q, v, header = ''] of SHOWN[lang]) assert.equal(asked(q, v, { header }), v, `[${header}] ${q} / ${v}`);
  });
  test(`비밀값을 적어 달라는 물음에 적은 값은 가려요(${lang})`, () => {
    for (const [q, v, header = ''] of COVERED[lang]) assert.equal(asked(q, v, { header }), '••••••', `[${header}] ${q} / ${v}`);
  });
}
test('쓰다 만 답(secretDraft, 정함 186): 질문·제목·보기 어디든 비밀을 뜻하는 낱말이 있으면 첫 글자부터 버리고, 그 밖에는 가릴 모양일 때만', () => {
  for (const [q, v, header = ''] of [...COVERED.ko, ...COVERED.en]) for (const said of [v, v.slice(0, 1)]) assert.equal(secretDraft({ question: q, header }, said), true, `[${header}] ${q} / ${said}`);
  const drops = (question, header = '', options = []) => secretDraft({ question, header, options }, 'x');
  for (const [q, h = ''] of [['인증 방법을 고르거나 토큰을 직접 적어 주세요'], ['토큰을 직접 입력할까요, 환경 변수에서 읽을까요?'], ['어떤 값을 쓸까요?', '인증'], ['어떻게 할까요?', '비밀번호'], ['카드 번호를 알려 주세요'], ['주민등록번호를 알려 주세요'], ['복구 코드를 알려 주세요'], ['웹훅 주소를 알려 주세요'], ['DATABASE_URL 을 알려 주세요'],
    ['How do you want to provide it?', 'API key'], ['What credentials should I use to log in?'], ['How should I authenticate?'], ['Type your PIN'], ['Set signingKey for prod'], ['비\u200b밀번호는요?'], ['ＡＰＩ 키는요?'],
    ['토큰 만료 기간은 얼마로 할까요?'], ['토큰 종류를 알려 주세요'], ['비밀번호 최소 길이는 몇 자로 할까요?'], ['이 코드를 어떻게 고칠까요?']]) assert.equal(drops(q, h), true, `[${h}] ${q}`);
  assert.equal(drops('어떻게 할까요?', '', [{ label: '토큰 넣기' }]), true, '보기의 이름');
  assert.equal(drops('어떻게 할까요?', '', [{ label: '직접', description: '비밀번호를 적어요' }]), true, '보기의 설명');
  for (const [q, v] of [['어느 DB 로 할까요?', 'Postgres 16'], ['여러 줄', '하나\n둘 '], ['어떤 색?', ''], ['브랜치 이름을 알려 주세요', 'main'], ['키보드 단축은 무엇으로 할까요?', 'x'], ['패키지를 올릴까요?', 'x'], ['레코드를 어떻게 지울까요?', 'x'], ['스키마를 바꿀까요?', 'x'], ['위키에 적을까요?', 'x'], ['PR 번호를 알려 주세요', '12'],
    ['Who is the author?', 'kim'], ['What keyboard layout?', 'us'], ['Which package should I update?', 'vite']]) assert.equal(secretDraft({ question: q }, v), false, q);
  // 이름은 줄마다 따로 봐요: 보기를 한 글로 이으면 끝 낱말로 아는 이름(PAT)을 놓쳤어요
  for (const [q, h, options] of [['GitHub PAT 을 알려 주세요', '', []], ['어떤 것을 쓸까요?', 'PAT', [{ label: '새로 만들기' }, { label: '직접 적기' }]], ['.env 내용을 붙여넣어 주세요', '', []], ['세션 값을 알려 주세요', '', []], ['DB 주소를 알려 주세요', '', []]]) assert.equal(drops(q, h, options), true, q);
  for (const q of ['Which pattern should I use?', 'Pat 에게 물어볼까요?', 'DB 스키마 이름을 알려 주세요', '세션 길이를 얼마로 할까요?']) assert.equal(drops(q), false, q);
  assert.equal(secretDraft({ question: '어떻게 연결할까요?' }, `ghp_${'a1B2'.repeat(9)}`), true);
});
test('긴 질문(10만 자)에서도 오래 걸리지 않아요: 길이가 네 배면 걸리는 시간도 네 배쯤', () => {
  const units = { 빈칸: ' ', 괄호: '(', '괄호와 글': '(가나다 ', '붙여 쓴 이름': '비밀번호토큰', '띄어 쓴 이름': '비밀번호 토큰 ', '여기에': '여기에 ', 어떤: '어떤 ', 문장: '비밀번호를 알려 주세요. ', 줄: '토큰이 필요해요\n', which: 'which ', 'do you have': 'do you have a ', '로 온': '이메일로 온 ', 자리: '6자리 ', 밑줄: 'A_KEY_', 마침표: '.' };
  const took = (s) => { const at = process.cpuUsage(); hideTyped([{ id: 'q', question: `토큰 ${s}x`, header: s }], { q: 'hunter2' }); secretDraft({ question: `가 ${s}x` }, s); hideTyped([{ id: 'q', question: '비밀번호를 알려 주세요' }], { q: s }); const { user, system } = process.cpuUsage(at); return (user + system) * 1e3; };
  for (const size of [2e3, 25e3]) for (const [what, unit] of Object.entries(units)) {
    const [short, long] = [size, size * 4].map((n) => unit.repeat(Math.ceil(n / unit.length)));
    let [least, longest, ratio] = [Infinity, Infinity, Infinity];
    for (let i = 0; i < 40 && (i < 2 || ratio >= 12); i += 1) { least = Math.min(least, took(short)); longest = Math.min(longest, took(long)); ratio = longest / Math.max(least, 1e6); }
    assert.ok(ratio < 12, `${what} ${size}: ${ratio.toFixed(1)}배`);
  }
});
test('여러 개 고르기에 덧붙인 값은 그 값만 가려요', () => {
  const more = { options: [{ label: 'A 방식' }, { label: 'B, C' }], multi: true };
  assert.equal(asked('사용할 비밀번호를 알려 주세요', 'A 방식, hunter2', more), 'A 방식, ••••••');
  assert.equal(asked('사용할 비밀번호를 알려 주세요', 'hun,ter2, A 방식', more), '••••••, A 방식');
  assert.equal(asked('비밀번호를 알려 주세요', 'B, C, A 방식', more), 'B, C, A 방식', '쉼표가 든 보기');
  assert.equal(asked('색은?', 'A 방식, 빨강', more), 'A 방식, 빨강');
});
test('가리는 것은 기록뿐: 답이 없으면 그대로 없고, 받은 답 자체는 바꾸지 않아요', () => {
  const answers = { a: 'hunter2' };
  hideTyped([{ id: 'a', question: '비밀번호를 알려 주세요', options: [] }], answers);
  assert.deepEqual(answers, { a: 'hunter2' });
  assert.equal(hideTyped([], null), null);
});
