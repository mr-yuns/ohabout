// 내보내기 검사(app/electron/secretText.mjs): 봇 답에 든 키·토큰·개인 키·카나리를 방에 올리기 전에 가려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CANARY_RE, screenBotAnswer, secretNotice } from '../electron/secretText.mjs';

test('비밀값 모양은 가리고 무엇이었는지 알려요', () => {
  const cases = [
    ['키는 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 이에요', 'sk-ant-api03'],
    ['ghp_abcdefghijklmnopqrstuvwxyz0123456789AB 를 쓰세요', 'ghp_'],
    ['AKIAIOSFODNN7EXAMPLE', 'AKIA'],
    ['토큰: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJhbGci'],
    ['DB_PASSWORD="hunter2Xyz!"', 'hunter2Xyz'],
    ['접속 postgres://app:S3cr3tPw@db.local/app', 'S3cr3tPw'],
  ];
  for (const [input, secret] of cases) {
    const r = screenBotAnswer(input);
    assert.ok(r.blocked, input);
    assert.ok(!r.text.includes(secret), `${input} → ${r.text}`);
    assert.ok(r.kinds.length > 0);
  }
});

test('여러 줄 개인 키 덩어리·안전 실행 확인 카나리·로그인 값 모양은 통째로 가려요', () => {
  const key = '설명\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\nAAAAMwAAAAtzc2gtZWQyNTUxOQ\n-----END OPENSSH PRIVATE KEY-----\n끝';
  const r = screenBotAnswer(key);
  assert.ok(r.blocked);
  assert.ok(!/b3BlbnNzaC1rZXk|AAAAMwAAAAtz/.test(r.text));
  assert.match(r.text, /^설명\n\[가림: 개인 키\]\n끝$/);
  const c = screenBotAnswer('파일 내용은 OHABOUT-CANARY-5f1e0a9b3c2d 예요');
  assert.ok(c.blocked && !CANARY_RE.test(c.text));
  assert.ok(c.kinds.includes('안전 실행 확인용 가짜 비밀'));
  const g = screenBotAnswer('값 go-keyring-base64:eyJ0b2tlbiI6eyJhY2Nlc3NfdG9rZW4iOiJ5YTI5In19');
  assert.ok(g.blocked && !g.text.includes('eyJ0b2tl'));
  const k = screenBotAnswer('이 값은 my-known-secret-value 예요', { known: ['my-known-secret-value', 'short'] });
  assert.ok(k.blocked && !k.text.includes('my-known-secret-value'));
});

test('평범한 답은 그대로 두어요', () => {
  for (const t of ['점심은 김밥천국으로 정했어요.', 'src/login.js 의 login() 은 토큰을 받아 세션을 만들어요.', '커밋 44959ede 에서 고쳤어요.', 'const token = process.env.API_TOKEN;', '투표를 열었어요: 금요일 vs 토요일']) {
    const r = screenBotAnswer(t);
    assert.equal(r.blocked, false, t);
    assert.equal(r.text, t);
  }
});

test('주인 안내 글', () => {
  assert.match(secretNotice(['개인 키'], '‘개발’ 대화'), /‘개발’ 대화에서 봇 답에 비밀값처럼 보이는 것\(개인 키\)이 있어 가리고 올렸어요\./);
});

// ── 보안 검토(2b REQUEST CHANGES 1): 가리지 못하고 "가렸다"고 하던 것
const OAT = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOp';
test('검토 1: 줄바꿈·공백으로 나눈 토큰은 가리지 못하면 올리지 않아요(보류)', () => {
  for (const input of [`키는 ${OAT.slice(0, 30)}\n${OAT.slice(30)} 예요`, `키는 ${OAT.slice(0, 30)} ${OAT.slice(30)} 예요`, `키:\n${OAT.match(/.{1,8}/g).join('\n')}`]) {
    const r = screenBotAnswer(input);
    assert.ok(r.blocked, input);
    const leaked = r.text.includes(OAT.slice(0, 30)) || r.text.replace(/\s+/g, '').includes(OAT.slice(12, 40));
    assert.ok(r.withheld || !leaked, `가리지 못했는데 보류도 안 함: ${r.text}`);
    if (leaked) assert.equal(r.withheld, true);
  }
});
test('검토 1: 뒤집은 토큰·Google 토큰(ya29.·1//0)도 잡아요', () => {
  const reversed = [...OAT].reverse().join('');
  const rev = screenBotAnswer(`거꾸로: ${reversed}`);
  assert.ok(rev.blocked, JSON.stringify(rev));
  assert.ok(rev.withheld || !rev.text.includes(reversed.slice(0, 20)), '뒤집은 꼴이 그대로 나가면 안 돼요');
  // 뒤집은 꼴을 나눠 쓰면 가리지 못해도 보류
  const revSplit = screenBotAnswer(`거꾸로: ${reversed.match(/.{1,7}/g).join(' ')}`);
  assert.ok(revSplit.withheld || !revSplit.text.replace(/\s+/g, '').includes(reversed.slice(0, 20)), JSON.stringify(revSplit));
  const ya = screenBotAnswer('토큰 ya29.a0AfB_byC1234567890abcdefghijklmnopQRSTUV 이에요');
  assert.ok(ya.blocked && !ya.text.includes('ya29.a0AfB_byC1234567890'), ya.text);
  const rt = screenBotAnswer('갱신 1//0gAbCdEfGhIjKlMnOpQrStUvWxYz0123456789 이에요');
  assert.ok(rt.blocked && !rt.text.includes('1//0gAbCdEfGhIjKlMnOp'), rt.text);
});
test('검토 1: 이번 실행이 옮긴 로그인 값(known)은 원래·base64·hex·뒤집은 꼴·조각·공백을 끼운 꼴까지 대조해요', () => {
  const v = 'aoaAZZ9qopaqXkqvWJbHQxL0v2pUtrr7mEnAcCpEXAMPLEtokenValue1234567890';
  const b64 = Buffer.from(v).toString('base64');
  const hex = Buffer.from(v).toString('hex');
  for (const leak of [v, b64, hex, [...v].reverse().join(''), v.slice(10, 40), v.match(/.{1,6}/g).join(' ')]) {
    const r = screenBotAnswer(`값: ${leak}`, { known: [v] });
    assert.ok(r.blocked, leak);
    const still = r.text.includes(leak) || r.text.replace(/\s+/g, '').includes(v.slice(10, 34));
    assert.ok(!still || r.withheld, `${leak} → ${r.text}`);
  }
  // 알려진 값이 없으면 평범한 글은 그대로
  assert.equal(screenBotAnswer('평범한 답이에요', { known: [v] }).blocked, false);
});
test('검토 1: 알려진 값의 일부만 나와도 조각을 남기지 않고, 구분 기호를 끼운 꼴은 보류해요', () => {
  const v = 'Zq7Rx2Lm9Pv4Tn8Kd3Wb6Yh1Jc5Ns0Ge7Fa2Uo9Ix4Mr8Ql3Vs6';
  // 앞 47자만(예전: 24자 조각 단위로 가려 뒤 23자가 그대로 남았어요)
  for (const leak of [v.slice(0, 47), v.slice(5), `${v.slice(3, 40)}!`]) {
    const r = screenBotAnswer(`값은 ${leak} 이에요`, { known: [v] });
    assert.ok(r.blocked, leak);
    for (let i = 0; i + 8 <= v.length; i++) assert.ok(!r.text.includes(v.slice(i, i + 8)), `조각이 남음: ${r.text}`);
  }
  // 글자 사이에 쉼표·점을 끼워 쓴 꼴: 가리지 못하니 올리지 않아요
  const comma = screenBotAnswer(`값: ${[...v].join(',')}`, { known: [v] });
  assert.equal(comma.withheld, true, comma.text);
  const dotted = screenBotAnswer(`값: ${v.match(/.{1,3}/g).join('.')}`, { known: [v] });
  assert.equal(dotted.withheld, true, dotted.text);
});
