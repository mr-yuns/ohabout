// 설정 검색의 찾기 규칙(lib/settingsSearch.js, Mac 설정·폰 설정이 함께 씀)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesSetting, searchSettings, typingQueries } from '../src/lib/settingsSearch.js';
import { createI18n } from '../core/i18n/index.mjs';

const LIST = ['강조색', '글자 크기', '방해 금지', '로그아웃', '비밀번호', '화면', '값 정리', 'Dark mode'];
const find = (q) => searchSettings(q, (want) => LIST.filter((x) => matchesSetting(x, want)));

test('띄어쓰기를 가리지 않고 찾되, 이웃한 낱말의 끝과 처음이 붙어 맞지는 않음', () => {
  assert.deepEqual(find('글자크기'), ['글자 크기']);
  assert.deepEqual(find('방해금지'), ['방해 금지']);
  assert.deepEqual(find('로그 아웃'), ['로그아웃']);
  assert.deepEqual(find('ㄱㅈㅋㄱ'), ['글자 크기']);
  assert.deepEqual(find('darkmode'), ['Dark mode']);
  assert.equal(matchesSetting('이름 직함', '름직'), false);
  assert.equal(matchesSetting('이름 직함', '이름직'), true);
  assert.equal(matchesSetting('Hide me from the member list', 'theme'), false);
  assert.equal(matchesSetting('Hide me from the member list', 'memberlist'), true);
});

// 두벌식으로 한 글자씩 칠 때 칸에 지나가는 모든 모습
const KEYS = { ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ' };
const FIRST = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'; const MID = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'; const LAST = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const PAIRS = { ㄱㅅ: 'ㄳ', ㄴㅈ: 'ㄵ', ㄴㅎ: 'ㄶ', ㄹㄱ: 'ㄺ', ㄹㅁ: 'ㄻ', ㄹㅂ: 'ㄼ', ㄹㅅ: 'ㄽ', ㄹㅌ: 'ㄾ', ㄹㅍ: 'ㄿ', ㄹㅎ: 'ㅀ', ㅂㅅ: 'ㅄ' };
const syl = (a, b, c = 0) => String.fromCharCode(0xac00 + (FIRST.indexOf(a) * 21 + MID.indexOf(b)) * 28 + c);
function passing(word) {
  const seen = []; let done = '';
  for (const ch of word) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code < 0 || code > 11171) { done += ch; seen.push(done); continue; }
    const first = FIRST[Math.floor(code / 588)]; const mid = MID[Math.floor((code % 588) / 28)]; const last = LAST[code % 28].trim();
    // 다음 글자의 첫소리는 앞 글자의 받침으로 먼저 붙어요
    const prev = done.charCodeAt(done.length - 1) - 0xac00;
    const tail = prev >= 0 && prev < 11172 ? LAST[prev % 28].trim() : null;
    const joined = tail === null ? '' : tail ? PAIRS[tail + first] : first;
    const at = joined ? LAST.indexOf(joined) : -1;
    seen.push(at > 0 ? done.slice(0, -1) + String.fromCharCode(0xac00 + prev - (prev % 28) + at) : done + first);
    const [v] = KEYS[mid] || [mid];
    seen.push(done + syl(first, v)); seen.push(done + syl(first, mid));
    if (last) { const two = Object.keys(PAIRS).find((k) => PAIRS[k] === last); if (two) seen.push(done + syl(first, mid, LAST.indexOf(two[0]))); }
    done += ch; seen.push(done);
  }
  return seen;
}

test('한글을 치는 동안 없다고 깜빡이지 않음: 첫 글자를 치는 동안은 묶음 그대로이거나 결과가 있고, 그 뒤로는 그 줄이 늘 나옴', () => {
  assert.deepEqual(passing('강조색'), ['ㄱ', '가', '가', '강', '강ㅈ', '강조', '강조', '강조', '강좃', '강조새', '강조새', '강조색'], '시험 도구가 두벌식대로 지나가는지');
  assert.ok(passing('비밀번호').includes('비밃'));
  for (const word of LIST.slice(0, 7)) for (const seen of passing(word)) {
    const got = find(seen);
    assert.ok([...seen].length === 1 ? got === null || got.length : got?.includes(word), `${word}: ${seen} → ${JSON.stringify(got)}`);
  }
  assert.deepEqual(find('강ㅈㆍ'), ['강조색'], '천지인');
});

test('받침까지 친 글자는 첫소리만으로 넓혀 찾지 않고, 겹받침의 앞만 친 것은 이어서 찾음', () => {
  const rows = ['다크 모드', '값 정리', '새 값'];
  const got = (q) => searchSettings(q, (want) => rows.filter((x) => matchesSetting(x, want)));
  assert.deepEqual(got('모델'), [], '모드가 아님');
  assert.deepEqual(got('새 갑'), ['새 값']);
  assert.deepEqual(got('모ㄷ'), ['다크 모드'], '첫소리만 친 것은 그대로');
});

test('천지인에서 한 단추를 여러 번 눌러 지나가는 글자로도 끊기지 않고 찾음', () => {
  const rows = ['알림', '이름', '프로필', '값 정리', '다크 모드', '언어'];
  const got = (q) => searchSettings(q, (want) => rows.filter((x) => matchesSetting(x, want)));
  for (const [q, want] of [['알링', '알림'], ['안', '알림'], ['알ㄴ', '알림'], ['이릉', '이름'], ['프로핀', '프로필']]) assert.ok(got(q)?.includes(want), q);
  assert.deepEqual(got('알링'), ['알림']);
  assert.deepEqual(got('모델'), [], '넓혀도 모드가 아님');
});

test('정말 없는 말이면 없다고 하고, 한글이 아니면 넓혀 찾지 않음', () => {
  assert.deepEqual(find('없는설정이름'), []);
  assert.deepEqual(find('로밍'), []);
  assert.deepEqual(find('xyz'), []);
  assert.deepEqual(typingQueries('dark'), []);
  assert.equal(find(' '), null);
  assert.equal(find('ㅂ'), null);
});

test('영어 두 글자까지는 낱말의 처음만 봄. 한글과 세 글자부터는 낱말 속도', () => {
  assert.equal(matchesSetting('Phone notifications', 'on'), false);
  assert.equal(matchesSetting('Turn on sounds', 'ON'), true);
  for (const q of ['a', 'ac', 'C', 'co']) assert.equal(matchesSetting('Accent color', q), true, q);
  for (const q of ['e', 'en', 'or']) assert.equal(matchesSetting('Accent color', q), false, q);
  assert.equal(matchesSetting('Accent color', 'cent'), true);
  assert.equal(matchesSetting('내 AI와 Mac', 'ai'), true, '영어 바로 뒤의 한글');
  assert.equal(matchesSetting('내AI', 'ai'), true, '한글 바로 뒤의 영어');
  assert.equal(matchesSetting('로그인한 기기', '인'), true);
});

test('흔한 다른 말은 두 언어의 낱말에 있고, Mac 설정 메뉴도 같은 규칙으로 찾음', () => {
  const asks = {
    ko: { mode: '다크모드 야간모드 darkmode dark_mode', font: '폰트', sound: '진동 벨소리 음소거 푸시', accountDelete: '탈퇴', password: '비번 패스워드', signOut: '로그오프', account: '닉네임 프사', appearance: '배경 background 테마 색상', language: '영어', support: '문의 도움말', bot: '별명', devices: '디바이스', ai: '챗봇 인공지능', about: '업데이트' },
    en: { mode: 'dark_mode', font: 'font', sound: 'vibration vibrate mute push', accountDelete: 'delete_account deactivate', password: 'passcode', signOut: 'log_out logout log_off', account: 'avatar picture', appearance: 'background theme colour', language: 'english', support: 'help contact', devices: 'sessions', notify: 'dnd', ai: 'chatbot assistant', about: 'changelog' },
  };
  for (const [lang, all] of Object.entries(asks)) {
    const { t } = createI18n(lang);
    for (const [key, list] of Object.entries(all)) for (const q of list.split(' ')) assert.ok(matchesSetting(t(`settings.keys.${key}`, { language: '', news: true }), q.replace('_', ' ')), `${lang} ${key} ${q}`);
  }
  const mac = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(mac, /searchSettings\(query, \(want\) => tabs\.filter\(\(tb\) => matchesSetting\(/);
  for (const k of ['mode', 'font', 'sound', 'accountDelete', 'signOut', 'support']) assert.ok(mac.includes(`t('settings.keys.${k}')`), k);
});
