// agent (ko).
import { withJosa } from '../josa.mjs';
export default {
  foot: {
    connect: '에이전트 연결',
  },
  files: {
    notImage: '이미지가 아니에요.',
    image: '이미지',
    fullOutput: '출력 전체',
  },
  mcp: {
    menuOf: '{name} 메뉴',
    needLogin: '로그인이 필요해요',
    loginBtn: '로그인하기',
    lost: '연결이 끊겼어요',
    checking: '확인하는 중',
    none: '연결된 MCP 서버가 없어요.',
    checkingShort: '확인 중',
    reconnecting: '다시 연결하는 중',
    reconnectBtn: '다시 연결',
    turnOn: '{name} 켜기',
    signIn: '{name} 앱이나 터미널에서 로그인해 주세요.',
    openTerminal: '터미널에서 열기',
    less: '접기',
    more: '{n}개 더 보기',
  },
  import: {
    title: '이전 작업 가져오기',
    desc: '이 Mac의 {name}에 남은 작업을 여기서 이어 가요.',
    find: '작업 검색',
    reading: '{name}의 작업 목록을 읽고 있어요',
    unsupported: (p) => `${withJosa(p.name, '은는')} 이전 작업 목록을 알려 주지 않아요.`,
    empty: '가져올 작업이 없어요.',
    noMatch: '‘{query}’에 맞는 작업이 없어요.',
    list: '{name}의 이전 작업',
    importing: '가져오는 중',
    done: '가져옴 · 열기',
    go: '가져오기',
  },
};
