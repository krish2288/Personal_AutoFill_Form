import { describe, expect, it } from 'vitest';
import { evaluateUrlScriptability } from '../../src/shared/permissions';

describe('evaluateUrlScriptability', () => {
  it('allows standard http and https pages', () => {
    expect(evaluateUrlScriptability('https://example.com/apply')).toEqual({
      scriptable: true,
      origin: 'https://example.com',
    });
    expect(evaluateUrlScriptability('http://127.0.0.1:4173/form')).toEqual({
      scriptable: true,
      origin: 'http://127.0.0.1:4173',
    });
  });

  it('rejects undefined tab URL when activeTab is not granted', () => {
    const res = evaluateUrlScriptability(undefined);
    expect(res.scriptable).toBe(false);
    expect(res.origin).toBeNull();
    expect(res.reason).toContain('activeTab');
  });

  it('rejects browser internal, file, and web store URLs', () => {
    for (const restricted of [
      'chrome://extensions',
      'edge://settings',
      'about:blank',
      'chrome-extension://abcdefghijklmnop/dashboard.html',
      'file:///C:/resume.pdf',
      'https://chromewebstore.google.com/detail/something',
      'https://microsoftedge.microsoft.com/addons/detail/something',
      'not-a-valid-url',
    ]) {
      const res = evaluateUrlScriptability(restricted);
      expect(res.scriptable).toBe(false);
    }
  });
});
