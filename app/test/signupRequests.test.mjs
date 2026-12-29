// 설정 › 사용자 관리의 가입 신청 한 목록(결정 D9)과 앱 관리자에게 보이는 회사 목록(설정 › 회사, 보기만)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companiesOf, companyOf, signupRequests } from '../src/lib/org.js';

test('가입 신청: 앱 관리자 신청과 회사 관리자 신청을 한 목록으로, 같은 사람은 회사 줄 하나', () => {
  const app = [
    { id: 1, name: 'A', email: 'a@acme.com', domain: 'acme.com', status: 'pending', approvalBy: 'org', createdAt: '2026-01-02' },
    { id: 2, name: 'B', email: 'b@gmail.com', domain: 'gmail.com', status: 'pending', approvalBy: 'app', createdAt: '2026-01-01' },
    { id: 3, name: 'C', email: 'c@other.com', domain: 'other.com', status: 'pending', approvalBy: 'org', createdAt: '2026-01-03' },
    { id: 4, name: 'D', email: 'd@acme.com', domain: 'acme.com', status: 'active' },
  ];
  const org = [{ id: 1, name: 'A', email: 'a@acme.com', createdAt: '2026-01-02' }];
  const list = signupRequests(app, org);
  assert.deepEqual(list.map((u) => [u.id, u.via, u.byOrg]), [[2, 'app', false], [1, 'org', false], [3, 'app', true]]);
  assert.equal(list.find((u) => u.id === 1).domain, 'acme.com');
});

test('가입 신청: 회사 관리자만이면 회사 신청만, 앱 관리자만이면 앱 신청만(회사 신청은 보기만)', () => {
  assert.deepEqual(signupRequests([], [{ id: 5, email: 'e@acme.com' }]).map((u) => [u.id, u.via, u.domain]), [[5, 'org', 'acme.com']]);
  assert.deepEqual(signupRequests([{ id: 6, status: 'pending', approvalBy: 'org' }], []).map((u) => u.byOrg), [true]);
  assert.deepEqual(signupRequests(null, null), []);
});

test('회사 목록: 공개 메일은 빼고 도메인마다 구성원·대기 수와 대표 관리자, 구성원 많은 차례', () => {
  assert.equal(companyOf({ domain: 'gmail.com' }), '');
  assert.equal(companyOf({ domain: 'ACME.com' }), 'acme.com');
  const users = [
    { id: 1, name: 'A', domain: 'acme.com', status: 'active', orgAdmin: true, orgRole: 'main' },
    { id: 2, name: 'B', domain: 'acme.com', status: 'active', orgAdmin: true, orgRole: 'sub' },
    { id: 3, name: 'C', domain: 'acme.com', status: 'pending' },
    { id: 4, name: 'D', domain: 'beta.io', status: 'active' },
    { id: 5, name: 'E', domain: 'gmail.com', status: 'active' },
    { id: 6, name: 'F', domain: 'beta.io', status: 'disabled' },
  ];
  assert.deepEqual(companiesOf(users), [
    { domain: 'acme.com', members: 2, pending: 1, admin: 'A' },
    { domain: 'beta.io', members: 1, pending: 0, admin: '' },
  ]);
});
