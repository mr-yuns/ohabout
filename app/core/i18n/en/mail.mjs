// mail (en). Subject and body of the account emails the server sends. The product name Oh! About stays as is in every language.
const rejected = (p) => `A password reset was declined on one of your signed-in devices, so this code alone can't set a new password until ${p.until}. If you approve it on a signed-in device, you can continue right away. If you didn't ask for this, change the password of your email account too.`;
// Who to tell when it wasn't the owner (support: the support address, which the button in the email also uses; without one, the person who runs the server)
const tell = (p) => (p.support ? 'contact support.' : 'let the person who runs the server know.');
const notAsked = (p) => `If you didn't request this, ${tell(p)}`;
const notMyTemp = (p) => `If you didn't ask for this, don't share the code with anyone, and ${tell(p)}`;
// When the password was changed in the app but not by the owner (canReset: the server lets people reset it by email from the sign-in screen)
const notMine = (p) => `If this wasn't you, ${p.canReset ? 'set a new one right away with “Forgot your password?” on the sign-in screen, and ' : ''}${tell(p)}`;

export default {
  recoverySubject: 'Oh! About password reset verification code {code}',
  // {until}: declined on a signed-in device, so this code alone can't set a new password until then (it still works with a temporary password made later; empty otherwise). The HTML email adds recoveryRejected separately
  recoveryBody: (p) => `Your password reset verification code is ${p.code}. Enter it on the Oh! About password reset screen.\nIt expires in 10 minutes.${p.until ? `\n\n${rejected(p)}` : " If you didn't request this, ignore this email."}`,
  recoveryRejected: rejected,
  signupSubject: 'Oh! About sign-up verification code {code}',
  signupBody: "Your Oh! About sign-up verification code is {code}.\nEnter this code on the app's sign-up screen. It expires in 10 minutes.\n\nIf you didn't request this, ignore this email.",
  resetDoneSubject: 'Your Oh! About password was reset',
  resetDoneBody: (p) => `A new password was set in Oh! About, and your previous devices were signed out. ${notAsked(p)}`,
  // To the account owner when an admin creates a temporary password
  tempMadeSubject: 'A temporary Oh! About password was created for you',
  tempMadeBody: (p) => `An admin created a temporary password for this account, and all your devices were signed out. Signing in with it also needs a verification code sent to this email address.\n\n${notMyTemp(p)}`,
  // To the account owner when the password was changed in the app
  changedSubject: 'Your Oh! About password was changed',
  changedBody: (p) => `The password for this account was changed in the app, and every other device was signed out. ${notMine(p)}`,
  // Lines at the end of the plain-text body of the three emails above (the table and button in the HTML email)
  noticeDetails: (p) => `When: ${p.when}\nAccount: ${p.email}${p.support ? `\nSupport: ${p.support}` : ''}`,
  // Copy for the HTML email (server mailTemplates.mjs). It goes out in one message together with the subject and plain-text body above.
  htmlSignupTitle: 'Sign-up verification code',
  htmlSignupLead: "Enter this code on the app's sign-up screen.",
  htmlSignupPre: 'Your Oh! About sign-up verification code is {code}. It expires in 10 minutes.',
  htmlSignupWhy: 'You got this email because someone used {email} to sign up for Oh! About.',
  htmlRecoveryTitle: 'Password reset verification code',
  htmlRecoveryLead: 'Enter it on the Oh! About password reset screen.',
  htmlRecoveryPre: 'Your password reset verification code is {code}. It expires in 10 minutes.',
  htmlRecoveryWhy: 'You got this email because someone asked to reset the password of {email}.',
  htmlExpires: 'It expires in 10 minutes.',
  htmlIgnore: "If you didn't request this, ignore this email.",
  htmlPhish: 'Oh! About will never ask for this code by phone or message.',
  htmlCodeLabel: 'Verification code',
  htmlDoneTitle: 'Your password was reset',
  htmlDoneLead: 'A new password was set in Oh! About, and your previous devices were signed out.',
  htmlDonePre: 'A new password was set and your previous devices were signed out.',
  htmlDoneNotMe: notAsked,
  htmlDoneWhen: 'When',
  htmlDoneAccount: 'Account',
  htmlDoneCta: 'Contact support',
  htmlDoneCtaSubject: "I didn't request a password reset",
  htmlTempTitle: 'A temporary password was created',
  htmlTempLead: 'An admin created a temporary password for this account, and all your devices were signed out. Signing in with it also needs a verification code sent to this email address.',
  htmlTempPre: 'An admin created a temporary password, and all your devices were signed out.',
  htmlTempNotMe: notMyTemp,
  htmlTempCtaSubject: "I didn't ask for a temporary password",
  htmlChangedTitle: 'Your password was changed',
  htmlChangedLead: 'The password for this account was changed in the app, and every other device was signed out.',
  htmlChangedPre: 'The password for this account was changed in the app.',
  htmlChangedNotMe: notMine,
  htmlChangedCtaSubject: "I didn't change my password",
  htmlDoneWhenValue: '{weekday}, {month} {date}, {time} {meridiem} KST',
  htmlMonths: 'Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec',
  htmlWeekdays: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat',
  htmlAm: 'AM',
  htmlPm: 'PM',
};
