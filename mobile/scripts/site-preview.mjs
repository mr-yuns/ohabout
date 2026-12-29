// Public mobile previews use the real renderer with fictional account and Mac data.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { createI18n } from '../../app/core/i18n/index.mjs';
import { PEOPLE } from '../../app/scripts/shotWorld.mjs';

export function fixtureFor(lang) {
  const t = (ko, en) => lang === 'en' ? en : ko;
  const members = ['me', 'lee', 'kim', 'park', 'choi'];
  const names = t(['서하', '민재', '하늘', '지우', '유나'], ['Avery', 'Sam', 'Jordan', 'Riley', 'Casey']);
  const titles = t(['제품', '기획', '개발', 'QA', '디자인'], ['Product', 'Planning', 'Engineering', 'QA', 'Design']);
  const rooms = [
    ['weekend', '주말 모임', 'Weekend plans', '토요일 11시에 공원 입구에서 만나요.', 'Meet at the park entrance on Saturday at 11.', 2],
    ['reading', '같이 읽어요', 'Book club', '다음 책 후보를 세 권 골랐어요.', 'I shortlisted three books for next time.', 3],
    ['studio', '디자인 노트', 'Design notes', '새 아이콘 스케치를 올렸어요.', 'The new icon sketches are ready.', 4],
    ['lunch', '오늘의 점심', 'Lunch crew', '정원 앞 카페에 자리를 예약했어요.', 'I booked a table at the garden café.', 1],
  ];
  const botNames = t(['빌드 도우미', '릴리스 노트', '주간 요약'], ['Build helper', 'Release notes', 'Weekly digest']);
  const lastMsg = t('가는 길에 차를 가져갈게요.', 'I’ll bring tea on my way over.');
  return {
    spaceName: t('스튜디오 일요일', 'Sunday Studio'), PEOPLE: Object.fromEntries(members.map((k,i) => [k,{ ...PEOPLE[k], name:names[i], title:titles[i] }])),
    CHANNELS: rooms.map(([key,ko,en,msgKo,msgEn,tone], i) => ({ key, title:t(ko,en), tone, who:members,
      favorite:i===0, unread:1, msgs:[[[12,5,14,41-i], members[i+1], t(msgKo,msgEn)]] })),
    PHONE_DMS: [{key:'lee',with:'lee',unread:1,msgs:[[[12,5,13,25],'lee',lastMsg]]}],
    SVC_POSTERS:{}, FLOW:{}, GROUPS:[], BOT_ALIAS:{},
    SVC_BOTS: ['build-helper','release-notes','weekly-digest'].map((handle,i) => ({ name:botNames[i], handle, runs:i===0 ? [['needs_owner','webhook',2]] : [] })),
    memos:[{text:t('토요일 준비물: 돗자리와 따뜻한 차', 'Saturday checklist: picnic blanket and tea'), pinned:true}],
    approvalTool: createI18n(lang).t('notes.svc.wait', { wait: '@pcWork' }),
    review:t('빌드 결과를 확인하고 릴리스 노트 초안을 작성해요.', 'Check the build and draft the release notes.'),
  };
}

// Only the debug remote bridge is replaced. The list, detail, request sheet and navigation are real.
export function macFixture(fixture) {
  return `(async () => {
    const {api, remote} = window.ohaboutShotSeed;
    const bots = (await api('GET','/api/svc-bots')).bots;
    const bot = bots.find(b => b.handle === 'build-helper');
    const room = (await api('GET','/api/rooms')).rooms.find(r => r.title === ${JSON.stringify(fixture.CHANNELS[0].title)});
    const now = new Date().toISOString();
    const item = {id:17, scope:{kind:'room',roomId:room.id}, roomTitle:room.title, ai:'codex', kind:'tool', tool:${JSON.stringify(fixture.approvalTool)}, detail:${JSON.stringify(fixture.review)}, summary:'', createdAt:now, canRespond:true, context:{kind:'chat'}, lines:1, diff:false, svcBot:{botId:bot.id,botName:bot.name,runId:1,pcWork:true}};
    const list = bots.map(b => ({id:b.id,name:b.name,photoV:0,state:'on',platform:'codex',thisMac:true,host:'MacBook Pro',hasHost:true,places:1,active:[],asks:b === bot ? 1 : 0,live:[],next:null,last:null}));
    remote.request = async (op, a) => {
      if (op === 'approval.list') return {items:[item]};
      if (op === 'info') return {device:'MacBook Pro',approvals:true,ais:[],folders:[]};
      if (op === 'solo.list') return {rows:[]};
      if (op === 'svcBots.list') return {bots:list};
      if (op === 'svcBots.open') return {bot:list.find(b => b.id === a?.botId), runs:[], cursor:null};
      if (op === 'ask.status') return {enabled:false,ready:'off'};
      return {};
    };
    remote.onMessage({type:'mac_status',macs:[{sid:'f'.repeat(24), device:'MacBook Pro', online:true,lastSeen:now}]});
  })()`;
}

export async function capture({call,read,steps,scene,out,lang}) {
  const base = join(out, scene.name + (lang==='en' ? '-en':'') + (scene.theme==='dark' ? '-dark':''));
  const still = async () => Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64');
  const verify = async () => {
    const visible = await read('document.body.innerText');
    if (lang==='en' && /[가-힣]/u.test(visible)) throw Error('English scene has Korean text: '+visible.match(/.{0,35}[가-힣].{0,35}/u)[0]);
    if (!visible.trim()) throw Error('Empty scene');
  };
  await verify();
  execFileSync('cwebp',['-quiet','-q','87','-o',base+'.webp','--','-'],{input:await still()});
  if (!scene.record) return;
  const dir = mkdtempSync(join(tmpdir(),'ohabout-phone-frames-'));
  try {
    let n=0, elapsed=0, done=false;
    const start=performance.now();
    const frames=(async () => { do {
      const png=await still();
      const last=Math.floor((performance.now()-start)/100);
      while(n<=last) writeFileSync(join(dir,String(n++).padStart(5,'0')+'.png'),png);
      elapsed=performance.now()-start;
      await delay(Math.max(0,n*100-elapsed));
    } while(!done); })();
    try {
      await delay(1100);
      for (const step of scene.record) { await steps([step]); await verify(); }
      await delay(1600);
    } finally { done=true; await frames; }
    execFileSync('ffmpeg',['-v','error','-y','-framerate','10','-i',join(dir,'%05d.png'),'-r','20','-c:v','libx264','-crf','21','-preset','medium','-pix_fmt','yuv420p','-movflags','+faststart',base+'.mp4']);
  } finally { rmSync(dir,{recursive:true,force:true}); }
  console.log('Recorded',base);
}
