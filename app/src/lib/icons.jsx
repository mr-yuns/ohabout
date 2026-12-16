import React, { memo } from 'react';

// 선으로만 그린 작은 아이콘 묶음
const I = ({ d, size = 16, sw = 1.6, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
    {d ? <path d={d} /> : children}
  </svg>
);

const DRAWN = {
  // 대화방 게임(core/games, design.md 시안 아이콘). Game: [+] 메뉴의 "게임" 줄, 나머지는 고르기 창의 종류별 칸
  Game: (p) => <I {...p}><rect x="3" y="7" width="18" height="11" rx="4" /><path d="M8 10.5v4M6 12.5h4" /><circle cx="15.5" cy="11.5" r=".9" fill="currentColor" /><circle cx="17.5" cy="13.8" r=".9" fill="currentColor" /></I>,
  Wheel: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 3v9l7.8 4.5M12 12l-7.8 4.5" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /></I>,
  Dice: (p) => <I {...p}><rect x="4" y="4" width="16" height="16" rx="3.5" /><circle cx="9" cy="9" r="1.2" fill="currentColor" /><circle cx="15" cy="15" r="1.2" fill="currentColor" /><circle cx="15" cy="9" r="1.2" fill="currentColor" /><circle cx="9" cy="15" r="1.2" fill="currentColor" /></I>,
  Ticket: (p) => <I {...p}><path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z" /><path d="M14 7v10" strokeDasharray="2 2" /></I>,
  Hand: (p) => <I {...p} d="M7 12V6.5a1.4 1.4 0 0 1 2.8 0V11M9.8 10.5V5a1.4 1.4 0 0 1 2.8 0v5.5M12.6 10.5V6a1.4 1.4 0 0 1 2.8 0v5M15.4 11V8.5a1.4 1.4 0 0 1 2.8 0V14a6 6 0 0 1-6 6h-.6a5 5 0 0 1-4.1-2.1L5 14.6a1.4 1.4 0 0 1 2.2-1.7L7 14" />,
  Chain: (p) => <I {...p} d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  Choseong: (p) => <I {...p}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 9h4v6M13.5 9v6h4" /></I>,
  Quiz: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.4a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.6v.4" /><circle cx="12" cy="16.8" r=".7" fill="currentColor" /></I>,
  Twenty: (p) => <I {...p}><path d="M4 5h16v11H10l-4.5 3.5V16H4z" /><path d="M10.5 8.8a1.6 1.6 0 1 1 2.2 1.5c-.4.2-.7.5-.7 1v.3" /><circle cx="12" cy="13.6" r=".6" fill="currentColor" /></I>,
  Pinball: (p) => <I {...p}><path d="M5 21V10a7 7 0 0 1 14 0v11" /><circle cx="12" cy="9" r="2.4" /><path d="M7.5 18.5l3 1.5M16.5 18.5l-3 1.5" /></I>,
  // 핀볼 경주: [출발] 깃발, 경주 창 소리 켜기·끄기, [보기] 넓게
  Flag: (p) => <I {...p} d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  Sound: (p) => <I {...p}><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></I>,
  Mute: (p) => <I {...p}><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="m16 9.5 5 5m0-5-5 5" /></I>,
  Expand: (p) => <I {...p} d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />,
  // 오목: 무르기 요청(되돌리는 화살표)·수 다시 보기 재생/멈춤
  Undo: (p) => <I {...p} d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11" />,
  Play: (p) => <I {...p}><path d="M7 5l12 7-12 7z" fill="currentColor" /></I>,
  Pause: (p) => <I {...p}><path d="M8 5v14M16 5v14" /></I>,
  Omok: (p) => <I {...p}><path d="M4 8h16M4 12h16M4 16h16M8 4v16M12 4v16M16 4v16" /><circle cx="12" cy="12" r="2.6" fill="currentColor" /><circle cx="16" cy="8" r="2.4" fill="var(--surface)" /></I>,
  Liar: (p) => <I {...p}><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" /><circle cx="12" cy="12" r="2.6" /><path d="M4 4l16 16" /></I>,
  Mafia: (p) => <I {...p} d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  Terminal: (p) => <I {...p}><rect x="2.5" y="4" width="19" height="16" rx="3" /><path d="m6.5 9 3 3-3 3m6 0h4" /></I>,
  Home: (p) => <I {...p} d="M4 11l8-6.5 8 6.5M6 9.5V19a1 1 0 0 0 1 1h3.5v-5.5h3V20H17a1 1 0 0 0 1-1V9.5" />,
  Plus: (p) => <I {...p} d="M12 5v14M5 12h14" />,
  Minus: (p) => <I {...p} d="M5 12h14" />,
  Grid: (p) => <I {...p}><rect x="4" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" /></I>,
  Layers: (p) => <I {...p} d="M12 4l8.5 4.5L12 13 3.5 8.5zM3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" />,
  Sort: (p) => <I {...p} d="M4 7h16M7 12h10M10 17h4" />, // 정렬과 보기(대화 목록 머리)
  UpDown: (p) => <I sw={1.8} {...p} d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4" />,
  Sort2: (p) => <I sw={1.8} {...p} d="M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3" />, // 대화 목록 머리의 정렬: 위아래 화살표 둘
  Search: (p) => <I {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></I>,
  Compass: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></I>,
  // 웹 페이지(끝난 웹 검색·읽기 줄의 종류 표시)
  Globe: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></I>,
  Lock: (p) => <I {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></I>,
  Up: (p) => <I sw={2} {...p} d="M12 19V5M6 11l6-6 6 6" />,
  Reply: (p) => <I {...p} d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6v1" />,
  Copy: (p) => <I {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></I>,
  Edit: (p) => <I {...p} d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
  Wand: (p) => <I {...p} d="M4 20L15 9M14 4v2M19 9h2M18 4.5l-1.4 1.4M12.6 6.6l4.8 4.8" />, // 문장 다듬기(시안 c-wand)
  // 새로 쓰기(연필과 네모, iOS 메시지·메일의 새 글 단추): 폰 대화·에이전트 탭 머리줄 오른쪽
  Compose: (p) => <I {...p} d="M12 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V12M18.3 3.7a2.1 2.1 0 0 1 3 3L13 15l-4 1 1-4z" />,
  Trash: (p) => <I {...p} d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />,
  More: (p) => <I {...p} sw={2.4}><path d="M5 12h.01M12 12h.01M19 12h.01" /></I>,
  Close: (p) => <I {...p} d="M6 6l12 12M18 6L6 18" />,
  Check: (p) => <I sw={2} {...p} d="M5 12.5l4.5 4.5L19 7.5" />,
  Down: (p) => <I sw={1.8} {...p} d="M6 9l6 6 6-6" />,
  // 찾기의 이전 결과(다음 결과의 Down 과 짝): Up 은 보내기·업데이트용 화살표라 모양이 다릅니다.
  ChevronUp: (p) => <I sw={1.8} {...p} d="M6 15l6-6 6 6" />,
  Right: (p) => <I sw={1.8} {...p} d="M9 6l6 6-6 6" />,
  // 펼침 꺾쇠: 접힘(→)과 펼침(↓)을 같은 아이콘을 돌려서 보여 줍니다(motion.css 의 .chev).
  Bulb: (p) => <I sw={1.7} {...p} d="M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z" />,
  List: (p) => <I sw={1.7} {...p} d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />,
  Chevron: ({ open, className = '', ...p }) => <I sw={1.8} {...p} className={`chev${open ? ' open' : ''} ${className}`.trim()} d="M9 6l6 6-6 6" />,
  Left: (p) => <I sw={1.8} {...p} d="M15 6l-6 6 6 6" />,
  Question: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.2.9-1.2 1.7M12 16.6h.01" /></I>,
  Swap: (p) => <I {...p} d="M4 8h15M15.5 4.5L19 8l-3.5 3.5M20 16H5M8.5 12.5L5 16l3.5 3.5" />,
  Panel: (p) => <I {...p}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M15 5v14" /></I>,
  // 기기·화면 아이콘(폰 설정·기기 목록·실행할 Mac): 같은 Panel 아이콘이 테마·내 기기·Mac 에 함께 쓰여 뜻이 섞였음
  Phone: (p) => <I {...p}><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M10.5 18.5h3" /></I>,
  Laptop: (p) => <I {...p}><rect x="4.5" y="5" width="15" height="10.5" rx="1.8" /><path d="M2.5 19h19" /></I>,
  Sun: (p) => <I {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></I>,
  Moon: (p) => <I {...p} d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" />,
  Contrast: (p) => <I {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></I>,
  // 화면 분할(탭 줄의 분할 단추): 가운데 세로선과 양쪽 괄호. 오른쪽 패널(Panel)과 헷갈리지 않게 따로 둡니다.
  Split: (p) => <I {...p}><path d="M9 5H6.5A2.5 2.5 0 0 0 4 7.5v9A2.5 2.5 0 0 0 6.5 19H9" /><path d="M15 5h2.5A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5H15" /><path d="M12 3.5v17" /></I>,
  // 칸 접기·펴기 단추: 무엇을 접는지 보이게 그 칸 자리를 칠합니다(왼쪽 사이드바·세션 목록·오른쪽 정보 칸).
  SidebarLeft: (p) => <I {...p}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M9 5v14" /><rect x="4.6" y="6.6" width="3.2" height="10.8" rx="1" fill="currentColor" stroke="none" opacity=".45" /></I>,
  // 대화 목록 칸 접기·펼치기: 사이드바 접기(SidebarLeft)와 헷갈리지 않게 틀 없는 목록 모양
  ListPane: (p) => <I {...p}><path d="M9.5 7h10M9.5 12h10M9.5 17h10" /><circle cx="5" cy="7" r="1.1" fill="currentColor" stroke="none" /><circle cx="5" cy="12" r="1.1" fill="currentColor" stroke="none" /><circle cx="5" cy="17" r="1.1" fill="currentColor" stroke="none" /></I>,
  PanelRight: (p) => <I {...p}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M15 5v14" /><rect x="16.2" y="6.6" width="3.2" height="10.8" rx="1" fill="currentColor" stroke="none" opacity=".45" /></I>,
  People: (p) => <I {...p}><circle cx="9" cy="9" r="3.2" /><path d="M3 19c.7-3 3-4.6 6-4.6s5.3 1.6 6 4.6M16 6.2a3 3 0 0 1 0 5.6M17.5 14.8c1.8.6 3 2 3.5 4.2" /></I>,
  Building: (p) => <I {...p} d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h7A1.5 1.5 0 0 1 15 5.5V20M15 10h2.5a1.5 1.5 0 0 1 1.5 1.5V20M3 20h18M8.5 8h3M8.5 11.5h3M8.5 15h3" />,
  PersonAdd: (p) => <I {...p}><circle cx="10" cy="9" r="3.2" /><path d="M4 19c.7-3 3-4.6 6-4.6 1.4 0 2.6.3 3.6.9M18 13v6M15 16h6" /></I>,
  // 구성원 내보내기(채널 관리자): PersonAdd 와 같은 사람에 빼기 줄
  PersonRemove: (p) => <I {...p}><circle cx="10" cy="9" r="3.2" /><path d="M4 19c.7-3 3-4.6 6-4.6 1.4 0 2.6.3 3.6.9M15 16h6" /></I>,
  Folder: (p) => <I {...p} d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />,
  Link: (p) => <I {...p} d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" />,
  Out: (p) => <I {...p} d="M14 5h5v5M19 5l-8 8M11 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />,
  Warn: (p) => <I {...p} d="M12 4l9 16H3L12 4zM12 10v4M12 17h.01" />,
  Alert: (p) => <I {...p}><path d="M12 3l10 18H2L12 3zM12 10v4.5M12 17.5h.01" /></I>,
  Info: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6h.01" /></I>,
  // 단축키 목록(작업 탭 줄)·다시 켜기(멈춘 서비스 봇). 정보(Info)·지금 실행(Play)과 모양을 나눠요(docs/glossary.md 아이콘 표).
  Keyboard: (p) => <I {...p}><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M10.5 10h.01M14 10h.01M17 10h.01M8 14h8" /></I>,
  Power: (p) => <I {...p} d="M12 3.5v8M7.2 6.4a7 7 0 1 0 9.6 0" />,
  Shield: (p) => <I {...p} d="M12 3l7.5 3v5.5c0 4.5-3.1 8.2-7.5 9.5-4.4-1.3-7.5-5-7.5-9.5V6z" />,
  Gear: (p) => <I {...p} d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0" />,
  Archive: (p) => <I {...p} d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM3 4h18v4H3zM10 12h4" />,
  Exit: (p) => <I {...p} d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9" />,
  Clock: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></I>,
  // Google 연결(서비스 봇 PR 12, 목업 07·43): 편지 봉투(Gmail)·달력(Google Calendar)
  Mail: (p) => <I {...p}><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="M4 7l8 6 8-6" /></I>,
  Calendar: (p) => <I {...p}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8.5 3v4M15.5 3v4M8 14h2M12 14h2" /></I>,
  Doc: (p) => <I {...p} d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" />,
  Share: (p) => <I {...p} d="M12 15V4M8 8l4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />,
  Person: (p) => <I {...p}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c.8-3.6 3.5-5.5 7-5.5s6.2 1.9 7 5.5" /></I>,
  Bot: (p) => <I {...p}><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 8V4.5M9 13h.01M15 13h.01M9.5 16h5" /></I>,
  // 서비스 봇: 둥근 네모 안 번개(일을 자동으로 하는 봇). 에이전트(Bot, 로봇 얼굴)와 모양이 뚜렷이 달라요(2026-12 점검 Mac 막대 005)
  ServiceBot: (p) => <I {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><path d="M13.2 6.8L8.6 12.8h3.6l-1.4 4.4 4.6-6h-3.6l1.4-4.4z" /></I>,
  Bolt: (p) => <I {...p} d="M13 3L5.5 13.5h5.5L10 21l7.5-10.5H12L13 3z" />,
  Hook: (p) => <I {...p} d="M12 3.5a3 3 0 100 6 3 3 0 000-6zM6 14.5a3 3 0 100 6 3 3 0 000-6zM18 14.5a3 3 0 100 6 3 3 0 000-6zM10.6 9.2l-3.1 5.4M13.4 9.2l3.1 5.4M9 17.5h6" />,
  Branch: (p) => <I {...p} d="M7 3.5a2 2 0 110 4 2 2 0 010-4zM7 7.5v9M7 16.5a2 2 0 110 4 2 2 0 010-4zM17 16.5a2 2 0 110 4 2 2 0 010-4zM17 16.5V9a3 3 0 00-3-3h-3.5M12.5 4l-2 2 2 2" />,
  Wave: (p) => <I {...p} d="M3 12h4l2-5 4 10 2-5h6" />,
  Eye: (p) => <I {...p}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></I>,
  // 플러그: 에이전트 연결·웹훅 트리거. Bot 은 에이전트·사람의 봇에 써요
  Plug: (p) => <I {...p} d="M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21" />,
  // 끌어 옮기는 손잡이(점 여섯)·멈춤·그림·거르기·파일: 끌기 줄·거르기 칩·첨부에 쓰는 아이콘
  Grip: (p) => <I {...p} sw={2.4}><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" /></I>,
  Stop: (p) => <I {...p}><rect x="7" y="7" width="10" height="10" rx="1.5" /></I>,
  Camera: (p) => <I {...p} d="M4 8h4l2-3h4l2 3h4v11H4zM12 11a3 3 0 100 6 3 3 0 000-6z" />,
  Image: (p) => <I {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="M20.5 16l-4.5-4.5L7 19.5" /></I>,
  Filter: (p) => <I {...p} d="M4 6h16M7 12h10M10 18h4" />,
  File: (p) => <I {...p} d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />,
  Bell: (p) => <I {...p} d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />,
  Server: (p) => <I {...p}><rect x="4" y="4" width="16" height="7" rx="2" /><rect x="4" y="13" width="16" height="7" rx="2" /><path d="M8 7.5h.01M8 16.5h.01" /></I>,
  Tool: (p) => <I {...p} d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.7 2.7-2.3-.7-.7-2.3z" />,
  Clip: (p) => <I {...p} d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.8 1.8 0 0 1-2.5-2.5l7.7-7.7" />,
  Refresh: (p) => <I {...p}><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v5h-5" /></I>,
  Download: (p) => <I {...p}><path d="M12 4v11" /><path d="M7.5 11l4.5 4.5 4.5-4.5" /><path d="M5 19.5h14" /></I>,
  // 북마크(나만 보는 저장): 리본. 즐겨찾기(★)와 모양을 나눕니다.
  Bookmark: ({ filled, ...p }) => <I {...p} fill={filled ? 'currentColor' : 'none'} d="M7 4.5h10a1 1 0 0 1 1 1v14.2l-6-3.9-6 3.9V5.5a1 1 0 0 1 1-1z" />,
  Star: ({ filled, ...p }) => <I {...p} fill={filled ? 'currentColor' : 'none'} d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8z" />,
  // AI 사용 안 함: 로봇에 빗금(꺼짐). 채널의 내 AI 머리 줄·고르기 줄이 같은 것을 씁니다(AgentIcon 의 'none').
  BotOff: (p) => <I {...p}><path d="M8 8h9a3 3 0 0 1 3 3v5.5M18.6 18.6A3 3 0 0 1 17 19H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 2.4-2.9M12 8V4.5M9.5 16h3M4 4l16 16" /></I>,
  BellOff: (p) => <I {...p} d="M8.3 6.4A6 6 0 0 1 18 11v4.6M6 9.5V16l-1.5 2H17M10 20a2 2 0 0 0 4 0M4 4l16 16" />,
  Ladder: (p) => <I {...p} d="M7 3v18M17 3v18M7 7h10M7 12h10M7 17h10" />,
  Poll: (p) => <I {...p} d="M5 20V11M12 20V5M19 20v-6M3 20h18" />,
  Megaphone: (p) => <I {...p} d="M4 10v4h3l8 4.5V5.5L7 10zM18.5 9.5a3.5 3.5 0 0 1 0 5M7 14l1.2 5h2.3L9.6 15.5" />,
  Pin: (p) => <I {...p} d="M9 4h6l-1 6 3 3.5H7L10 10zM12 13.5V20" />,
  // 문장 다듬기: 큰 별 하나와 작은 별 하나(반짝임)
  Spark: (p) => <I {...p} d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z" />, // 별 하나(처음 설정 환영의 작업 공간)
  Sparkle: (p) => <I {...p}><path d="M10 4.5l1.6 4.4L16 10.5l-4.4 1.6L10 16.5l-1.6-4.4L4 10.5l4.4-1.6z" /><path d="M17.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" /></I>,
  Smile: (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M8.5 14.3c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8M9 10h.01M15 10h.01" /></I>,
  Chat: (p) => <I {...p} d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-7l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z" />,
  // 채운 아이콘(폰 탭바의 고른 탭): 선 아이콘과 같은 윤곽을 채워 고른 탭을 모양으로도 구분합니다(iOS 탭바 관례).
  ChatFill: (p) => <I {...p} fill="currentColor"><path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-7l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z" /></I>,
  BotFill: (p) => <I {...p}><rect x="4" y="8" width="16" height="11" rx="3" fill="currentColor" /><path d="M12 8V4.5" /><path d="M9 13h.01M15 13h.01" stroke="var(--bg, #fff)" strokeWidth="2.4" /><path d="M9.5 16h5" stroke="var(--bg, #fff)" /></I>,
  BellFill: (p) => <I {...p}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" fill="currentColor" /><path d="M10 20a2 2 0 0 0 4 0" /></I>,
  GearFill: (p) => <I {...p}><path fillRule="evenodd" fill="currentColor" d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0" /></I>,
  CheckAll: (p) => <I {...p} d="M2.5 12.5l4 4 8-8M11 15l1.5 1.5 9-9" />,
  Select: (p) => <I {...p}><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8.5 12.2l2.5 2.5 4.5-5" /></I>,
  At: (p) => <I {...p}><circle cx="12" cy="12" r="3.5" /><path d="M15.5 8.5v4.8a2.2 2.2 0 0 0 4.5 0V12a8 8 0 1 0-3.2 6.4" /></I>,
  // 그룹 대화 줄 앞의 # 표시
  Hash: (p) => <I {...p} d="M5 9h14M4.5 15h14M10.5 4 8.5 20M15.5 4l-2 16" />,
  // 채널(왼쪽 막대·폰 아래 탭): 말풍선 둘. Fill 은 폰에서 고른 탭.
  Channels: (p) => <I {...p} d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2zM20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1" />, // 말풍선 둘(Lucide messages-square)
  ChannelsFill: (p) => <I {...p}><path fill="currentColor" d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" /><path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1" /></I>,
  // 다이렉트 메시지(막대·폰 DM 탭): 말풍선 하나. Fill 은 폰에서 고른 탭.
  DmFill: (p) => <I {...p}><path fill="currentColor" d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" /></I>,
  Dm: (p) => <I {...p} d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" />, // 말풍선 하나(Lucide message-circle)
};

// 아이콘마다 memo: 받는 값(크기·굵기·class)이 같으면 다시 그리지 않아요. 글 하나가 와도 레일·목록의 아이콘 수백 개가
// 다시 그려지던 것(2026-12-16 측정 상위 1위)을 막아요. 쓰는 법은 그대로 <Icon.Home size={16} /> 예요.
export const Icon = Object.fromEntries(Object.entries(DRAWN).map(([name, Draw]) => {
  const Memo = memo(Draw);
  Memo.displayName = `Icon.${name}`;
  return [name, Memo];
}));
