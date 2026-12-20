import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appVersionAtLeast,
  shouldIssueDeepinfra,
  shouldWithholdGroq,
} from './deepinfra-stt';

describe('deepinfra stt gate', () => {
  it('treats an empty minimum as open to every client', () => {
    assert.equal(appVersionAtLeast('1.0.347+347', ''), true);
    assert.equal(appVersionAtLeast(undefined, undefined), true);
  });

  it('compares dotted versions and ignores the build suffix', () => {
    assert.equal(appVersionAtLeast('1.0.359+359', '1.0.359'), true);
    assert.equal(appVersionAtLeast('1.0.358+358', '1.0.359'), false);
    assert.equal(appVersionAtLeast('1.0.347+347', '1.0.359'), false);
    assert.equal(appVersionAtLeast(undefined, '1.0.359'), false);
  });

  it('issues DeepInfra only for the configured provider, key, and version', () => {
    assert.equal(
      shouldIssueDeepinfra({
        provider: 'deepinfra',
        apiKey: 'secret',
        appVersion: '1.0.347+347',
        minVersion: '',
      }),
      true,
    );
    assert.equal(
      shouldIssueDeepinfra({
        provider: 'gcp',
        apiKey: 'secret',
        appVersion: '1.0.359+359',
        minVersion: '',
      }),
      false,
    );
    assert.equal(
      shouldIssueDeepinfra({
        provider: 'deepinfra',
        apiKey: '',
        appVersion: '1.0.359+359',
        minVersion: '',
      }),
      false,
    );
    assert.equal(
      shouldIssueDeepinfra({
        provider: 'deepinfra',
        apiKey: 'secret',
        appVersion: '1.0.358+358',
        minVersion: '1.0.359',
      }),
      false,
    );
  });

  it('withholds Groq for DeepInfra and GCP', () => {
    assert.equal(shouldWithholdGroq('deepinfra'), true);
    assert.equal(shouldWithholdGroq('together'), true);
    assert.equal(shouldWithholdGroq('openrouter'), true);
    assert.equal(shouldWithholdGroq('gcp'), true);
    assert.equal(shouldWithholdGroq('groq'), false);
    assert.equal(shouldWithholdGroq(undefined), false);
  });
});
