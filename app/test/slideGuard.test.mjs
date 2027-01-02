// 고르는 부품 통일 지킴이(2026-12, Mac·폰 공용).
// 소유자: "모델·추론 강도를 고를 때 고른 표시가 툭 옮겨 가요. 밝기처럼 고른 바탕이 옆으로 미끄러지게, Mac·폰의 고르는 부품을 모두 같게."
// Mac(app/src)·폰(mobile/src)의 JSX 에서 하나만 고르는 묶음(role="radiogroup"·role="tablist", 분할 .seg·.mini-seg, 칩 줄 .chat-chips)을 모두 찾아,
// 공용 SlideGroup(ui/slide.jsx)으로 그리거나 같은 useSlideThumb(lib/slideThumb.js)을 쓰는지 봐요. 새로 만든 묶음이 툭 옮겨 가면 여기서 걸려요.
// 일부러 미끄러지지 않는 묶음은 아래 EXEMPT 에 까닭과 함께 적어요(없어진 묶음이 남아 있으면 그것도 걸려요).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.jsx') ? [path.join(d, e.name)] : []));
const MARK = /role="(?:radiogroup|tablist)"|role=\{[^}]*'(?:radiogroup|tablist)'[^}]*\}|className=(?:"|\{`)(?:seg|mini-seg|chat-chips)(?=[\s"`$])/g;

// 미끄러지지 않아도 되는 묶음: '파일|묶음 클래스' → 까닭
const EXEMPT = {
  // 색 견본: 고르면 화면 전체 색이 바뀌고, 견본 둘레 고리가 톡 나타나는 움직임(pop)을 그대로 둬요.
  'app/src/components/Onboarding.jsx|swatches ob-tones': '색 견본(고리가 톡 나타남, 화면 색이 통째로 바뀜)',
  'app/src/components/ThemePicker.jsx|accent-picker': '색 견본',
  'app/src/dialogs/Settings.jsx|tone-picks': '색 견본',
  'mobile/src/ui/Me.jsx|accent-picker': '색 견본',
  'mobile/src/ui/Setup.jsx|m-swatch': '색 견본',
  // 기본 라디오 단추·체크 표시 목록: 고른 표시가 항목 안의 단추·체크라 옮겨 갈 바탕이 없어요(iOS 설정 목록과 같음).
  'app/src/components/RoomSettingsPane.jsx|rs-picks': '라디오 동그라미 두 줄(고른 줄에 바탕이 없음)',
  'app/src/components/ServiceBotSettings.jsx|svc-callers': '라디오 동그라미 줄(고른 줄에 바탕이 없음)',
  'app/src/components/SvcConnect.jsx|svc-wiz-opts': '기본 라디오 단추 두 줄',
  'app/src/dialogs/OrgHomeDialog.jsx|user-list flat set-card org-home-list': '기본 라디오 단추 목록',
  'app/src/dialogs/Settings.jsx|user-list flat set-card': '찾은 사람 목록(찾기 결과 줄)',
  'mobile/src/ui/AiConsentSettings.jsx|': '체크 표시 목록(Choice)',
  'mobile/src/ui/BotSetup.jsx|': '체크 표시 목록(PickRow, 채널 봇 플랫폼 줄)',
  'mobile/src/ui/HomeAi.jsx|': '체크 표시 목록(PickRow, 새 작업 시트의 플랫폼 줄)',
  'mobile/src/ui/WorkspaceScreen.jsx|': '체크 표시 목록(PickRow, 작업 공간 플랫폼 줄 — 채널 봇 시트와 같은 공용 칸)',
  'mobile/src/ui/FolderSheet.jsx|folder-rows': '체크 표시 목록(작업 공간 폴더 줄)',
  'mobile/src/ui/OrgHome.jsx|m-grp': '체크 표시 목록(Choice)',
  'mobile/src/ui/OrgAdmin.jsx|ua-pick': '체크 표시 목록(사용자 관리의 사람 고르는 시트)',
  'mobile/src/ui/ReportsBlocks.jsx|': '체크 표시 목록(Choice, 거르기 시트)',
  'mobile/src/ui/SvcBotSettings.jsx|': '체크 표시 목록(Choice, 서비스 봇 플랫폼 줄·부를 수 있는 사람 — Mac 설정의 라디오 줄과 같음)',
  'mobile/src/ui/FlowChecks.jsx|fc-picks': '체크 표시 목록(Choice, 판단 요청의 선택지 줄 — 줄마다 설명이 붙은 긴 글)',
  'app/src/components/WordGames.jsx|': '체크 표시 목록(BotRows, 심판·진행자 줄)',
  // 게임 진행 중 고르기: 한 판에 한 번 고르고 바로 내거나(잠김), 줄 안에서 표 막대·동료 표가 따로 움직여요.
  'app/src/components/WordGames.jsx|word-choices': '게임 답(고르면 바로 내고 잠김)',
  'app/src/components/SecretGames.jsx|secret-votes': '투표 줄(줄마다 표 막대가 차오름)',
  'app/src/components/SecretGames.jsx|secret-night': '밤 고르기 줄(동료 표가 같이 보임)',
};

function scan() {
  const found = [];
  for (const tree of ['app/src', 'mobile/src']) {
    for (const f of walk(path.join(root, tree))) {
      const s = fs.readFileSync(f, 'utf8');
      const seen = new Set();
      for (const m of s.matchAll(MARK)) {
        const line = s.slice(s.lastIndexOf('\n', m.index) + 1, m.index);
        if (/^\s*(\*|\/\/|\/\*)|\{\/\*/.test(line)) continue; // 주석 안의 설명
        let i = m.index;
        while (i > 0 && !(s[i] === '<' && /[A-Za-z]/.test(s[i + 1]))) i--;
        if (seen.has(i)) continue;
        seen.add(i);
        const tag = s.slice(i + 1).match(/^[A-Za-z.]+/)[0];
        const head = s.slice(i, m.index + m[0].length + 200);
        const cls = ((head.match(/className=["{`]+([^"`$]*)/) || [])[1] || '').trim();
        // SlideGroup 이거나, SlideGroup 을 담은 이름(예: 여럿 고르기면 div), 아니면 같은 파일에서 useSlideThumb 이 ref 로 붙은 묶음
        const slides = tag === 'SlideGroup' || new RegExp(`const ${tag} = [^;]*SlideGroup`).test(s) || (/useSlideThumb\(/.test(s) && /^<[A-Za-z]+ ref=/.test(head));
        found.push({ key: `${path.relative(root, f).split(path.sep).join('/')}|${cls}`, slides });
      }
    }
  }
  return found;
}

test('Mac·폰의 하나만 고르는 묶음은 모두 SlideGroup·useSlideThumb 으로 고른 표시가 미끄러져요(빠진 것은 까닭과 함께 EXEMPT)', () => {
  const found = scan();
  assert.ok(found.filter((x) => x.slides).length >= 40, '미끄러지는 묶음이 충분히 잡힘(찾기 규칙이 깨지지 않음)');
  const stray = found.filter((x) => !x.slides && !(x.key in EXEMPT)).map((x) => x.key);
  assert.deepEqual(stray, [], '새 고르기 묶음은 SlideGroup(ui/slide.jsx)으로 그려요');
  const live = new Set(found.filter((x) => !x.slides).map((x) => x.key));
  assert.deepEqual(Object.keys(EXEMPT).filter((k) => !live.has(k)), [], 'EXEMPT 에 없어진 묶음이 남아 있지 않음');
});

test('지킴이가 실제 묶음을 알아봐요: 폰 분할·칩 줄·카드, Mac 분할·탭', () => {
  const keys = new Set(scan().filter((x) => x.slides).map((x) => x.key));
  for (const k of [
    'mobile/src/ui/Me.jsx|seg seg-n', 'mobile/src/ui/RoomShelf.jsx|chat-chips', 'mobile/src/ui/PeoplePick.jsx|preset-cards',
    'mobile/src/ui/Approvals.jsx|pm-opts', 'app/src/components/AskQuestion.jsx|pm-opts', 'app/src/components/WorkspaceConsentMac.jsx|consent-tabs', 'mobile/src/ui/Game.jsx|marble-maps phone', 'app/src/components/MiniSeg.jsx|mini-seg fit',
    'app/src/components/ServiceBots.jsx|svc-tabs', 'app/src/App.jsx|compact-pane-switch', 'app/src/ui.jsx|seg', 'app/src/components/GameBodies.jsx|rps-hands',
  ]) assert.ok(keys.has(k), k);
});
