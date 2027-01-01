// 내 계정 자리(내 메뉴·설정·계정 목록)에 보이는 내 이름. Mac·폰·메인 프로세스가 함께 써요.
// 서버의 본인 정보(server.js selfUser): name·title 은 회사 밖에서 남에게 보이는 값, realName·realTitle 은 내가 적은 값, alias 는 임시 이름,
// open 은 프로필 공개 여부예요. 옛 서버는 open 을 주지 않아요(그러면 적은 값 그대로).

/** 프로필을 비공개로 두었는지. 그러면 내 자리에서도 이름·사진 대신 임시 이름이고, 직함과 이메일은 비어요. */
export const isPrivate = (user) => user?.open === false;

/** 내가 적은 이름·직함(고치는 칸에 쓰는 값) */
export const ownName = (user) => user?.realName || user?.name || '';
export const ownTitle = (user) => user?.realTitle ?? user?.title ?? '';

export const cardName = (user) => (isPrivate(user) ? user.alias || user.name || '' : ownName(user));
export const cardTitle = (user) => (isPrivate(user) ? '' : ownTitle(user));
export const cardMail = (user) => (isPrivate(user) ? '' : user?.email || '');
