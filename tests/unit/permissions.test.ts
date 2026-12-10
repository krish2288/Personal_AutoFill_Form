import { describe, expect, it } from 'vitest';
import { evaluateUrlScriptability } from '../../src/shared/permissions';

describe('evaluateUrlScriptability', () => {
  it('allows standard http, https, and ordinary Google/Microsoft paths', () => {
    for (const allowed of [
      'https://example.com/apply',
      'http://127.0.0.1:4173/form',
      'https://chromewebstore.google.com.example.invalid/demo',
      'https://microsoftedge.microsoft.com/addons-example',
      'https://chrome.google.com/webstore-docs',
      'https://chrome.google.com/mail',
      'https://accounts.google.com/ServiceLogin',
    ]) {
      const res = evaluateUrlScriptability(allowed);
      expect(res.scriptable).toBe(true);
      expect(res.origin).toBe(new URL(allowed).origin);
    }
  });

  it('rejects undefined tab URL when activeTab is not granted', () => {
    const res = evaluateUrlScriptability(undefined);
    expect(res.scriptable).toBe(false);
    expect(res.origin).toBeNull();
    expect(res.reason).toContain('activeTab');
  });

  it('rejects browser internal schemes, extension stores, and invalid URLs', () => {
    for (const restricted of [
      'chrome://extensions',
      'chrome-untrusted://crosh',
      'edge://settings',
      'about:blank',
      'chrome-extension://abcdefghijklmnop/dashboard.html',
      'extension://abcdefghijklmnop/dashboard.html',
      'file:///C:/resume.pdf',
      'view-source:https://example.com',
      'data:text/html,<h1>Test</h1>',
      'javascript:alert(1)',
      'https://chromewebstore.google.com',
      'https://chromewebstore.google.com/detail/something',
      'https://chrome.google.com/webstore',
      'https://chrome.google.com/webstore/detail/something',
      'https://microsoftedge.microsoft.com/addons',
      'https://microsoftedge.microsoft.com/addons/detail/something',
      'not-a-valid-url',
    ]) {
      const res = evaluateUrlScriptability(restricted);
      expect(res.scriptable).toBe(false);
    }
  });
});
