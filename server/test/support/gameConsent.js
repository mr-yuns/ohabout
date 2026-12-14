import assert from 'node:assert/strict';

export async function gameConsent(call, roomId, tokens, providers, allowed = true) {
  for (const token of tokens) for (const provider of providers) {
    const result = await call('PUT', '/api/me/ai-consents', { provider, scope: 'game', roomId, version: 1, allowed }, token);
    assert.equal(result.status, 200);
  }
}
