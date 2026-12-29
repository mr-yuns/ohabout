// mail (ko). 서버가 계정 일로 보내는 메일의 제목과 본문이에요. 제품 이름 Oh! About 은 어느 언어에서도 그대로예요.
const rejected = (p) => `로그인된 기기에서 비밀번호 재설정을 거절해서 ${p.until}까지는 이 번호만으로는 비밀번호를 새로 정할 수 없어요. 로그인된 기기에서 승인하면 바로 할 수 있어요. 본인이 한 요청이 아니라면 이메일 계정의 비밀번호도 바꿔 주세요.`;
// 본인이 한 일이 아닐 때 알릴 곳(support: 고객 지원 메일 주소. 메일의 단추도 그 주소로 가요. 주소가 없는 서버면 그 서버를 맡은 사람)
const tell = (p) => `${p.support ? '고객 지원에' : 'Oh! About 운영자에게'} 알려 주세요.`;
const notAsked = (p) => `본인이 요청하지 않았다면 ${tell(p)}`;
const notMyTemp = (p) => `부탁한 적이 없다면 인증번호를 아무에게도 알려 주지 말고 ${tell(p)}`;
// 앱 안에서 비밀번호를 바꿨을 때, 본인이 한 일이 아니면 할 일(canReset: 로그인 화면에서 이메일로 다시 정할 수 있는 서버인지)
const notMine = (p) => `직접 바꾼 것이 아니면 ${p.canReset ? '로그인 화면의 ‘비밀번호를 잊었나요?’에서 바로 새로 정하고, ' : ''}${tell(p)}`;

export default {
  recoverySubject: 'Oh! About 비밀번호 재설정 인증번호 {code}',
  // {until}: 로그인된 기기에서 거절해 이때까지는 이 번호만으로는 새로 정할 수 없음(그 뒤에 만든 임시 비밀번호와 함께면 됨. 없으면 빈 값). HTML 메일에는 recoveryRejected 로 따로 넣어요
  recoveryBody: (p) => `비밀번호 재설정 인증번호는 ${p.code}예요. Oh! About의 비밀번호 재설정 화면에 입력해 주세요.\n10분 동안 사용할 수 있어요.${p.until ? `\n\n${rejected(p)}` : ' 본인이 요청하지 않았다면 이 이메일은 무시해 주세요.'}`,
  recoveryRejected: rejected,
  signupSubject: 'Oh! About 가입 인증번호 {code}',
  signupBody: 'Oh! About 가입 인증번호는 {code}예요.\n앱의 가입 화면에 이 번호를 입력해 주세요. 10분 동안 사용할 수 있어요.\n\n본인이 요청하지 않았다면 이 이메일은 무시해 주세요.',
  resetDoneSubject: 'Oh! About 비밀번호를 재설정했어요',
  resetDoneBody: (p) => `Oh! About에서 새 비밀번호를 정했고, 쓰던 기기에서는 모두 로그아웃됐어요. ${notAsked(p)}`,
  // 관리자가 임시 비밀번호를 만들었을 때 본인에게
  tempMadeSubject: 'Oh! About 임시 비밀번호가 만들어졌어요',
  tempMadeBody: (p) => `관리자가 이 계정의 임시 비밀번호를 만들었고, 모든 기기에서 로그아웃됐어요. 임시 비밀번호로 들어오려면 이 이메일로 받는 인증번호도 있어야 해요.\n\n${notMyTemp(p)}`,
  // 앱 안에서 비밀번호를 바꿨을 때 본인에게
  changedSubject: 'Oh! About 비밀번호가 바뀌었어요',
  changedBody: (p) => `앱에서 이 계정의 비밀번호를 바꿨고, 바꾼 기기 말고는 모두 로그아웃됐어요. ${notMine(p)}`,
  // 위 세 메일의 글 본문 끝에 붙는 줄(HTML 메일의 표와 단추에 해당)
  noticeDetails: (p) => `언제: ${p.when}\n계정: ${p.email}${p.support ? `\n고객 지원: ${p.support}` : ''}`,
  // HTML 메일(서버 mailTemplates.mjs)에 쓰는 문구예요. 위의 제목·글 본문과 함께 한 통으로 가요.
  htmlSignupTitle: '가입 인증번호',
  htmlSignupLead: '앱의 가입 화면에 이 번호를 입력해 주세요.',
  htmlSignupPre: 'Oh! About 가입 인증번호는 {code}예요. 10분 동안 사용할 수 있어요.',
  htmlSignupWhy: '이 이메일은 {email} 주소로 Oh! About 가입을 요청해서 보냈어요.',
  htmlRecoveryTitle: '비밀번호 재설정 인증번호',
  htmlRecoveryLead: 'Oh! About의 비밀번호 재설정 화면에 입력해 주세요.',
  htmlRecoveryPre: '비밀번호 재설정 인증번호는 {code}예요. 10분 동안 사용할 수 있어요.',
  htmlRecoveryWhy: '이 이메일은 {email} 계정의 비밀번호 재설정을 요청해서 보냈어요.',
  htmlExpires: '10분 동안 사용할 수 있어요.',
  htmlIgnore: '본인이 요청하지 않았다면 이 이메일은 무시해 주세요.',
  htmlPhish: 'Oh! About은 전화나 메시지로 인증번호를 묻지 않아요.',
  htmlCodeLabel: '인증번호',
  htmlDoneTitle: '비밀번호를 재설정했어요',
  htmlDoneLead: 'Oh! About에서 새 비밀번호를 정했고, 쓰던 기기에서는 모두 로그아웃됐어요.',
  htmlDonePre: '새 비밀번호를 정했고, 쓰던 기기에서는 모두 로그아웃됐어요.',
  htmlDoneNotMe: notAsked,
  htmlDoneWhen: '언제',
  htmlDoneAccount: '계정',
  htmlDoneCta: '고객 지원에 알리기',
  htmlDoneCtaSubject: '비밀번호 재설정을 요청하지 않았어요',
  htmlTempTitle: '임시 비밀번호가 만들어졌어요',
  htmlTempLead: '관리자가 이 계정의 임시 비밀번호를 만들었고, 모든 기기에서 로그아웃됐어요. 임시 비밀번호로 들어오려면 이 이메일로 받는 인증번호도 있어야 해요.',
  htmlTempPre: '관리자가 임시 비밀번호를 만들었고, 모든 기기에서 로그아웃됐어요.',
  htmlTempNotMe: notMyTemp,
  htmlTempCtaSubject: '임시 비밀번호를 부탁하지 않았어요',
  htmlChangedTitle: '비밀번호가 바뀌었어요',
  htmlChangedLead: '앱에서 이 계정의 비밀번호를 바꿨고, 바꾼 기기 말고는 모두 로그아웃됐어요.',
  htmlChangedPre: '앱에서 이 계정의 비밀번호를 바꿨어요.',
  htmlChangedNotMe: notMine,
  htmlChangedCtaSubject: '비밀번호를 바꾸지 않았어요',
  htmlDoneWhenValue: '{month}월 {date}일 ({weekday}) {meridiem} {time}',
  htmlMonths: '1,2,3,4,5,6,7,8,9,10,11,12',
  htmlWeekdays: '일,월,화,수,목,금,토',
  htmlAm: '오전',
  htmlPm: '오후',
};
