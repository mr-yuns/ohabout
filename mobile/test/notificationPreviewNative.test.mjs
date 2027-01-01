import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as e2ee from '@core/e2ee.mjs';
import { messagePreview } from '@core/notificationPreview.mjs';

// 네이티브에 CPU 10초까지만 줘요: 긴 글에서 [ 마다 줄 끝까지 다시 읽던 옛 식은 여기서 끊겨요(붐벼도 CPU 시간은 그대로)
const native = (bin, args, input) => JSON.parse(execFileSync('/bin/sh', ['-c', 'ulimit -t 10; exec "$0" "$@"', bin, ...args], { input: JSON.stringify(input), encoding: 'utf8' }));

test('iOS 네이티브가 JS 암호문·서식·첨부·이모지에 호환되고 변조·다른 방·다른 글쓴이를 거부합니다', {skip: process.platform !== 'darwin'}, () => {
  const temp = mkdtempSync(join(tmpdir(), 'ohabout-preview-native-'));
  const main = join(temp, 'main.swift');
  copyFileSync(fileURLToPath(new URL('./native/PreviewMain.swift', import.meta.url)), main);
  const binary = join(temp, 'preview-test');
  execFileSync('xcrun', ['--sdk', 'macosx', 'swiftc',
    '-target', process.arch === 'arm64' ? 'arm64-apple-macos13.0' : 'x86_64-apple-macos13.0',
    '-module-cache-path', join(temp, 'cache'),
    fileURLToPath(new URL('../ios/App/PreviewShared/PreviewMessage.swift', import.meta.url)), main, '-o', binary,
  ], {timeout:120000});
  const saved = { serverUrl: 'https://www.ohabout.com', userId: 2, notificationSession: 'a'.repeat(24), token: 'local-session-token' };
  const delivery = { recipientId: '2', notificationSession: saved.notificationSession };
  const fixtures = [...previewFixtures(), { saved, delivery, token: saved.token, expected: 'matched' },
    { saved: { ...saved, serverUrl: 'https://www.ohabout.com' }, delivery, token: saved.token, expected: 'matched' },
    { saved: { ...saved, serverUrl: 'https://www.ohabout.com.example' }, delivery, expected: '' },
    { saved, delivery: { ...delivery, recipientId: 3 }, expected: '' },
    { saved, delivery: { ...delivery, notificationSession: 'b'.repeat(24) }, expected: '' },
    { saved, delivery: { recipientId: 2 }, expected: '' },
    { saved, delivery, token: 'ended-session-token', expected: '' }];
  const actual = native(binary, [fileURLToPath(new URL('../ios/App/NotificationService', import.meta.url))], fixtures);
  assert.deepEqual(actual, fixtures.map((f)=>f.expected));
});

function previewFixtures() {
  const key = e2ee.newKey();
  const keys = {'7:1':e2ee.toBase64url(key)};
  const fixture = (text, extra = {}) => {
    const kind = extra.kind || 'chat';
    const content = {by:2,mid:'test-message',rev:0,text,...extra};
    const message = {id:10,roomId:7,kind,authorId:2,authorName:'다라',keyVersion:1,
      body:e2ee.encryptText(key,JSON.stringify(content),{roomId:7,kind:`msg.${kind}`,keyVersion:1})};
    return {message,keys,roomId:7,messageId:10,expected:messagePreview({kind,body:text,meta:extra})};
  };
  const good = [fixture('# 제목\n**안내** [문서](https://example.com)'), fixture('😀'.repeat(121)),
    fixture('',{files:[{mime:'image/png'},{mime:'image/jpeg'}]}), fixture('',{files:[{mime:'application/pdf'}]}),
    fixture('답 전문',{kind:'ai_draft',title:'**핵심 요약**'}),fixture('~~취소~~ · `코드`'),
    fixture('결과예요 ![화면 사진](./shots/a.png) 확인'), fixture('앞 ![](https://example.com/a.png) 뒤'),
    fixture('한글\u202e글\u2066\u0000정리'),
    // 짝이 맞지 않는 [ ( 는 그대로: 그 뒤의 온전한 링크와 그림은 글만 남아요
    fixture('[a [b](https://a.b/c) ![d](e'), fixture('![a] [b](c) ![](d) [](https://e) [f](https://g h) [i](https://j)'), fixture('![a](b\n[c](https://d\n[e](https://f)'),
    fixture('['.repeat(48000)), fixture('!['.repeat(24000)), fixture('[a](https://b'.repeat(3600)), // 네이티브가 푸는 가장 긴 글(잠근 크기 65,536자)쯤
    // AI 투표·사다리 블록(```ohabout-activity)은 JSON 대신 "[투표 제안]" 같은 짧은 표시로(core/activityRequest.mjs 의 activityPlainText 와 같은 결과)
    ...activityFixtures().map((text)=>fixture(text, text.startsWith('판정') ? {kind:'ai_draft',title:text} : {}))];
  const valid = fixture('본문');
  // 보낸 사람(잠금 화면 제목): 봇 글은 봇 이름(별칭 authorBotAlias, 없으면 "○○님의 봇"), 사람 글은 이름. 옛 "님의 AI"는 쓰지 않아요.
  const named = (message, sender) => ({ ...valid, message: { ...valid.message, ...message }, withSender: true, expected: `${sender} · ${valid.expected}` });
  const senders = [named({}, '다라'), named({ authorIsAi: true }, '다라님의 봇'), named({ authorIsAi: true, authorBotAlias: '도우미' }, '도우미'),
    named({ authorBotAlias: '도우미' }, '다라'),
    // 서비스 봇 글(meta.svcBot): 주인 이름·별칭이 아니라 봇 이름(별칭이 실려 와도 봇 이름이 앞섬)
    named({ authorIsAi: true, meta: { svcBot: { id: 4, name: 'CI 지킴이' } } }, 'CI 지킴이'),
    named({ authorIsAi: true, authorBotAlias: '도우미', meta: { svcBot: { id: 4, name: ' CI  지킴이 ' } } }, 'CI 지킴이'),
    named({ meta: { svcBot: { id: 4, name: 'CI 지킴이' } } }, '다라')];
  // 글 속의 사람: 잠긴 글에는 번호만 있고 이름은 서버가 실은 지금 것(core/people.mjs). 이름을 모르면 "…"
  const mention = fixture('@\uE0005\uE001님, @\uE0009\uE001 봐 주세요');
  const people = [{ ...mention, message: { ...mention.message, names: { 5: ' 소풍 가는 $1 고라니 ' } }, expected: '@소풍 가는 $1 고라니님, @… 봐 주세요' },
    { ...mention, expected: '@…님, @… 봐 주세요' }];
  // 알림 글의 언어: 앱이 저장한 언어(locale)가 en 이면 영어, ko 면 한국어, 그 밖의 언어 코드는 영어(네이티브는 en·ko 만 가짐)
  const localized = (locale, f, expected) => ({ ...f, locale, expected });
  const photos = (n, mime = 'image/png') => fixture('', { files: Array.from({ length: n }, () => ({ mime })) });
  const english = [
    localized('en', photos(1), '1 photo'), localized('en', photos(2), '2 photos'), localized('en', photos(1, 'application/pdf'), '1 attachment'),
    localized('en', photos(3, 'application/pdf'), '3 attachments'), localized('ko', photos(1), '사진 1장'), localized('ja', photos(2), '2 photos'),
    localized('en', fixture('```ohabout-activity\n{"kind":"poll"}\n```'), '[Poll suggestion]'),
    localized('en', fixture('```ohabout-activity\n{"kind":"ladder"}\n```'), '[Ladder suggestion]'),
    localized('en', fixture('```ohabout-activity\n{"kind":"game"}\n```'), '[Game suggestion]'),
    localized('en', fixture('```ohabout-activity\n{"oops":true}\n```'), '[Poll or ladder suggestion]'),
    localized('en', named({ authorIsAi: true }, ''), "다라's bot · " + valid.expected),
    localized('en', named({ authorIsAi: true, authorName: '' }, ''), "Someone's bot · " + valid.expected),
    localized('ko', named({ authorIsAi: true, authorName: '' }, ''), '알 수 없음님의 봇 · ' + valid.expected),
  ];
  const invalid = [
    {...valid,roomId:8}, {...valid,messageId:11}, {...valid,keys:{}},
    {...valid,message:{...valid.message,authorId:3}}, {...valid,message:{...valid.message,kind:'question'}},
    {...valid,message:{...valid.message,deleted:true}}, {...valid,message:{...valid.message,body:valid.message.body + '!'}},
  ].map((f)=>({...f,expected:''}));
  return [...good,...senders,...people,...english,...invalid];
}


const javaHome = process.env.OHABOUT_PREVIEW_JAVA_HOME;
const jsonJar = process.env.OHABOUT_PREVIEW_JSON_JAR;

test('Android AES-GCM 코드가 JS 암호문에 호환되고 잘못된 방·글쓴이·변조를 거부합니다', {
  skip: !javaHome || !jsonJar,
}, () => {
  const temp = mkdtempSync(join(tmpdir(), 'ohabout-preview-java-'));
  execFileSync(join(javaHome, 'bin/javac'), ['-cp', jsonJar, '-d', temp,
    fileURLToPath(new URL('./native/android/util/Base64.java', import.meta.url)),
    fileURLToPath(new URL('./native/PreviewMain.java', import.meta.url)),
    fileURLToPath(new URL('../android/app/src/main/java/com/ohabout/mobile/PreviewMessage.java', import.meta.url)),
  ]);
  const fixtures = previewFixtures();
  const actual = native(join(javaHome, 'bin/java'), ['-cp', temp + ':' + jsonJar, 'com.ohabout.mobile.PreviewMain', fileURLToPath(new URL('../android/app/src/main/res', import.meta.url))], fixtures);
  assert.deepEqual(actual, fixtures.map((f)=>f.expected));
});

// 네이티브(Swift·Java)가 JS 와 같은 결과를 내야 하는 투표·사다리 블록 모양들: 변형 울타리, 한 줄, 닫히지 않음, 여러 개, 종류 모름
function activityFixtures() {
  const poll = JSON.stringify({kind:'poll',question:'점심',options:['국밥','피자']});
  const ladder = JSON.stringify({kind:'ladder',title:'커피',players:['가','나'],results:['커피','통과']});
  // 대화방 게임 제안(kind:"game"): "[게임 제안]"으로(Swift·Java 의 activityLabel 에 game 을 더함)
  const game = JSON.stringify({kind:'game',game:'dice',title:'커피 내기',config:{target:'low'},ready:true});
  return [
    '투표를 준비했어요.\n\n```ohabout-activity\n' + poll + '\n```',
    '앞 글\n```json ohabout-activity\n' + poll + '\n```\n뒤 글',
    '```OHABOUT_ACTIVITY json\n' + ladder + '```',
    '  ~~~ohabout-activity\n' + ladder + '\n  ~~~',
    '한 줄 ```ohabout-activity ' + poll + '```\n```ohabout-activity ' + poll + '```',
    '쓰는 중\r\n```ohabout-activity\r\n{"kind":"ladder","title":"커',
    '둘\n```ohabout-activity\n' + poll + '\n```\n가운데 **굵게**\n````ohabout-activity\n' + ladder + '\n````\n끝',
    '```ohabout-activity\n{"oops":true}\n```',
    '판정 ```ohabout-activity 제목',
    // 줄 중간에서 시작한 블록(여러 줄·한 줄)과 닫는 울타리 뒤에 이어 쓴 글: JSON 이 새지 않고 뒤 글이 남습니다(notificationPreview.mjs 의 splitActivityFences)
    'foo ```ohabout-activity\n' + ladder + '\n```',
    '앞 글 ```ohabout-activity ' + poll + '``` 뒤 글',
    '앞 ~~~json ohabout-activity\n' + poll + '\n~~~\n끝',
    '여러 줄 ```ohabout-activity\n' + ladder + '``` 이어서',
    '````ohabout-activity\n' + poll + '\n````',
    // 줄 맨 앞의 닫는 울타리 뒤에 이어 쓴 글(언어 이름 같은 낱말 하나·투표·사다리 여는 줄은 그대로)
    '```ohabout-activity\n' + poll + '\n``` 뒤 글',
    '앞\n```ohabout-activity\n' + poll + '\n```뒤 글\n끝',
    '```json ohabout-activity\n' + poll + '\n```  done now',
    '``` ohabout-activity\n' + poll + '\n```\n끝',
    '코드\n```js\nx\n```\n```ohabout-activity\n' + poll + '\n```',
    '게임을 열까요?\n\n```ohabout-activity\n' + game + '\n```',
    '앞 글 ```ohabout-activity ' + game + '``` 뒤 글',
    '둘\n```ohabout-activity\n' + ladder + '\n```\n```ohabout-activity\n' + game + '\n```',
  ];
}

