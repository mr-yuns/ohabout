# 보안 정책 · Security Policy

## 지원하는 버전 · Supported versions

보안 수정은 `main` 브랜치와 가장 최근 릴리스에만 적용해요.

Security fixes are applied to the `main` branch and the latest release only.

| 버전 · Version | 지원 · Supported |
| --- | --- |
| 최신 릴리스 · latest release | 예 · Yes |
| 이전 릴리스 · older releases | 아니요 · No |

## 취약점 알리기 · Reporting a vulnerability

**공개 이슈에 취약점을 올리지 마세요.** 저장소의 **Security** 탭에서 **Report a vulnerability** 를 눌러 GitHub Security Advisories 로 비공개로 알려 주세요.

**Please do not report security vulnerabilities through public issues.** Use the **Report a vulnerability** button on the repository's **Security** tab to send a private report through GitHub Security Advisories.

https://github.com/mr-yuns/ohabout/security/advisories/new

알려 주실 때 다음을 담아 주시면 빨리 확인할 수 있어요.

Please include, where possible:

- 영향받는 부분(서버 `server/`, Mac 앱 `app/`, 모바일 앱 `mobile/`)과 버전 또는 커밋 · affected component and version or commit
- 재현 순서나 개념 증명 · steps to reproduce or a proof of concept
- 예상되는 영향(예: 종단간 암호화 우회, 권한 상승, 다른 사용자 자료 노출) · expected impact

받은 신고는 확인한 뒤 답을 드리고, 고친 뒤에는 원하시면 보고자를 advisory 에 함께 적어요.

We will acknowledge your report, keep you updated while we investigate, and credit you in the advisory if you wish.

## 범위 · Scope

Oh! About의 보안 설계는 [종단간 암호화 설계안](docs/e2ee-design.md)에 있어요. 특히 "막는 것과 못 막는 것" 절에 적힌 알려진 한계는 그 자체로는 취약점이 아니에요.

The security design is described in [docs/e2ee-design.md](docs/e2ee-design.md) (Korean). Limitations already listed in its threat model section are known and are not considered vulnerabilities by themselves.

자체 호스팅 서버의 설정 실수(예: 프록시 없이 `TRUST_PROXY` 켜기)는 [server/deploy.md](server/deploy.md)를 참고해 주세요.

For self-hosting configuration mistakes, such as turning on `TRUST_PROXY` without a proxy, see [server/deploy.md](server/deploy.md) (Korean).
