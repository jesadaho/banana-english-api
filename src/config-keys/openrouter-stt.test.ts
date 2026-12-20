import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shouldIssueOpenRouter } from './openrouter-stt';

describe('openrouter stt gate', () => {
  it('issues OpenRouter only for the configured provider, key, and version', () => {
    assert.equal(
      shouldIssueOpenRouter({
        provider: 'openrouter',
        apiKey: 'secret',
        appVersion: '1.0.347+347',
        minVersion: '',
      }),
      true,
    );
    assert.equal(
      shouldIssueOpenRouter({
        provider: 'together',
        apiKey: 'secret',
        appVersion: '1.0.359+359',
        minVersion: '',
      }),
      false,
    );
    assert.equal(
      shouldIssueOpenRouter({
        provider: 'openrouter',
        apiKey: '',
        appVersion: '1.0.359+359',
        minVersion: '',
      }),
      false,
    );
  });
});
