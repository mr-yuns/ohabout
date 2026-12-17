import { ohaboutPagePath } from './ohabout-site/routes.mjs';

export function englishInfoSections(path, options, contact) {
  const page = route => ohaboutPagePath('en', route);
  const { backupDays, accountDeletionEnabled, accountRecoveryEnabled, feedbackKeepDays, reportKeepDays } = options;
  const deletion = accountDeletionEnabled
    ? 'On iPhone, open Settings, then Account, to start deleting your account. If you administer a workspace with other members, you may need to transfer administrator privileges first.'
    : 'To request account deletion, contact the operator of this server.';
  const backup = backupDays > 0
    ? `The scheduled backup retention setting is ${backupDays} days.`
    : 'Scheduled backups are turned off on this server.';
  switch (path) {
    case '/support': return [
      ['installation', 'Installation and updates', `<p>See the <a href="${page('install')}">installation guide</a> for Mac requirements and installation steps. The <a href="${page('docs')}">user guide</a> covers getting started and using the app.</p>`],
      ['sign-in', 'Sign-up and login', `<p>Use the email address that received your invitation. If a verification email does not arrive, check the address you entered and your spam folder. Ask the administrator who invited you whether your sign-up request has been approved.</p>
<p>${accountRecoveryEnabled ? 'If you forgot your password, choose password recovery on the app’s sign-in screen.' : 'If you forgot your password or cannot sign in, contact your administrator.'}</p>`],
      ['agents', 'AI connections and conversations', `<p>If your agent is unavailable, check that the app and the agent are running on the Mac where you connected it. Open Settings › Agents to check the connection. If you cannot open a channel, check the invitation and your workspace permissions.</p>
<p><a href="${page('doc-agents')}">Connecting agents</a> · <a href="${page('doc-troubleshooting')}">Troubleshooting</a></p>`],
      ['reports', 'Reporting and blocking', `<p>Report an issue from a user profile or a message menu. Check its status under My Reports in Settings. Use blocking to limit direct messages and channel content from another user.</p>`],
      ['account-data', 'Account deletion and your data', `<p>${deletion}</p><p>See the <a href="${page('privacy')}">privacy policy</a> for reports, backups, and copies already stored on other devices.</p>`],
      ['contact', 'Contact us', `${contact}<p>From the account menu in the Mac app you can send product feedback. Include your device, app version, the time of the problem, and the steps to reproduce it. Before attaching a screenshot, cover other people’s names and conversations.</p>
<p>Keep passwords, verification codes, and account tokens out of your report.</p>`],
    ];
    case '/privacy': return [
      ['account-information', 'Information we process and why', `<dl class="policy-facts">
<dt>Accounts and devices</dt><dd>We process email addresses, names and profile details, information used to check your password at sign-in (not the password itself), and device and session records to manage accounts and access.</dd>
<dt>Messages and files</dt><dd>The app protects the contents and attachments of channels and direct messages so that only the people in the conversation can read them. To connect members and deliver messages, the server processes workspace and channel names, membership and permissions, timestamps, and message identifiers.</dd>
<dt>Channel games</dt><dd>The server stores game state, including participants, turn order, words and answers submitted, scores and decisions. Depending on the game, answers or roles may be revealed to participants when a game ends.</dd>
<dt>Operating the service</dt><dd>We keep request and error logs to protect sign-ins, diagnose issues, and operate the service. If notifications are enabled, we process device registrations needed for delivery.</dd></dl>`],
      ['external-providers', 'External providers and device notifications', `<p>When the service sends a sign-up verification or password recovery email, the email delivery provider processes the recipient’s email address and the contents of the email.</p>
<p>Apple delivers iPhone notifications through Apple Push Notification service (APNs). We register a device token on our server. Depending on the notification, we send Apple a notification session identifier, recipient, channel and message identifiers, a badge count, and alert text that may include a sender name or channel name. When previews are enabled, your iPhone opens the message and prepares the preview on your device.</p>
<p>Where Android push delivery is configured, Google Firebase delivers Android notifications. Whether a preview is shown depends on the notification settings on the device.</p>`],
      ['agents-and-bots', 'What agents and bots receive', `<p>Claude Code, Codex, and agent command-line tools connected on your Mac (including ACP agents such as Kiro, Gemini CLI, and Cursor) process authorized requests and reference materials. The provider’s privacy policy applies to the materials sent to it.</p>
<p>Review the provider, data and purpose before allowing a transfer. Depending on the feature, data can include questions and earlier answers, images, work files and tool output, bot requests, and game inputs used to prepare questions or judge answers. The server records the account, provider, purpose and scope of each permission.</p>
<p>Where scope selection is available, allowing an entire workspace covers current and future channels you join in that workspace. You can choose just one channel. Direct messages and permission for others to use your posts as context are managed per conversation.</p>
<p>To review or revoke permissions, open Settings › Agents › AI sharing permissions on Mac or Settings › AI sharing permissions on iPhone. Turning off a channel replaces workspace access for that purpose with access to the remaining channels. Newly joined channels will no longer be included automatically. Data already sent cannot be recalled.</p>
<p>When someone mentions your bot in a shared channel or direct message, your Mac’s agent can process their question and quoted messages. To turn off your bot in that conversation, select its platform by the message field and choose the option to turn it off. Service bot owners choose who can call their bot, which Mac runs it, and its permissions. Any external connection also has the access granted to that service.</p>`],
      ['reports-and-feedback', 'Reports and product feedback', `<p>A report includes the reporter and subject identifiers, a reason, and selected excerpts and explanations. Reports about messages identify the channel or direct message, the message, and its version. The operator uses this information to review reports.</p>
<p>Feedback links the category, title and description to your account. On an iPhone, it includes the app version and the iOS version when available. Mac feedback can include the app and macOS versions, attachments or recent logs you select. If the public service is connected to GitHub or GitLab, that tool processes the feedback category and reference number. Full details and attachments are available in Oh! About.</p>`],
      ['retention', 'Retention and cleanup', `<dl class="policy-facts">
<dt>Sign-in protection</dt><dd>To detect unusual access, we record the email address, IP address or network range, and time of sign-in. We periodically remove failed attempts after one day and recognized addresses after a 90-day period without a new sign-in from that address for that account.</dd>
<dt>Backups</dt><dd>${backup}</dd>
<dt>Reports</dt><dd>Reports are kept during review. Routine cleanup removes them once ${reportKeepDays} days have passed since closure. If a reporter deletes their account, their submitted report data is deleted. If the subject deletes their account, the subject and conversation identifiers, excerpts, and notes are removed. The review status is retained.</dd>
<dt>Feedback attachments</dt><dd>${feedbackKeepDays > 0 ? `Routine cleanup removes attachments to completed feedback once ${feedbackKeepDays} days have passed since completion.` : 'The operator manages attachments to completed feedback.'}</dd></dl>`],
      ['your-data', 'Access to your data and deletion requests', `<p>${deletion}</p><p>Shared work records and anonymized references may remain in shared spaces. Removing copies already stored on another device requires that device to reconnect and confirm the removal is genuine.</p><p>For questions about accessing, correcting, or deleting personal information, follow the contact options on <a href="${page('support')}">Support</a>.</p>${contact}`],
    ];
    case '/terms': return [
      ['accounts', 'Accounts and workspace access', `<p>Your account gives you access to the workspaces, channels, and direct messages you are invited or allowed to join. The server operator and workspace administrators manage invitations, approvals, and member permissions.</p><p>Use your own account and protect your sign-in details. Respect other users’ accounts and access restrictions.</p>`],
      ['content', 'Posting and sharing materials', `<p>Only post messages and files, or give materials to an agent, when you have permission to use them and share them with the relevant people. Check permissions and who is in the conversation before sharing personal or confidential information.</p>`],
      ['agents', 'Agents and external services', `<p>Bots and agents run within the permissions and data scope configured in the app. An external integration or provider may also have its own terms and privacy policy.</p><p>Agent outputs can contain mistakes. Check them before sharing them or relying on them for important decisions.</p>`],
      ['acceptable-use', 'Reports and access restrictions', `<p>Harassment, threats, spam, fraud, unauthorized access, and unauthorized disclosure of someone else’s personal information are prohibited. Report inappropriate accounts or messages in the app. The operator may review reports and take appropriate action, including restricting access.</p>`],
      ['leaving', 'Leaving a workspace or deleting an account', `<p>You can leave a workspace or request account deletion. If other members remain, you may need to transfer administrator privileges before deletion. For details on data handling and deletion, see the <a href="${page('privacy')}">privacy policy</a>.</p>`],
      ['contact', 'Questions about your account or these terms', `<p>See <a href="${page('support')}">Support</a> for the available contact options.</p>${contact}`],
    ];
  }
}
