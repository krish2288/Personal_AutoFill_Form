import { describe, expect, it } from 'vitest';
import { classifyMessageSender, sanitizeDocumentText } from '../../src/shared/security';

const OWN_ID = 'pafaextensiontestid1234567890abcd';

describe('classifyMessageSender', () => {
  it('accepts trusted extension UI pages including Dashboard opened inside a browser tab', () => {
    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          url: `chrome-extension://${OWN_ID}/sidepanel.html`,
        },
        OWN_ID,
      ),
    ).toEqual({
      kind: 'trusted_ui',
      senderUrl: `chrome-extension://${OWN_ID}/sidepanel.html`,
    });

    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          url: `chrome-extension://${OWN_ID}/dashboard.html`,
          origin: `chrome-extension://${OWN_ID}`,
          frameId: 0,
          tab: { id: 12, url: `chrome-extension://${OWN_ID}/dashboard.html` },
        },
        OWN_ID,
      ),
    ).toEqual({
      kind: 'trusted_ui',
      senderUrl: `chrome-extension://${OWN_ID}/dashboard.html`,
    });
  });

  it('accepts top-level content script senders with valid origin', () => {
    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          frameId: 0,
          origin: 'https://example.com',
          tab: { id: 42, url: 'https://example.com/form' },
        },
        OWN_ID,
      ),
    ).toEqual({
      kind: 'content_script',
      tabId: 42,
      frameId: 0,
      origin: 'https://example.com',
      documentId: undefined,
    });
  });

  it('rejects foreign extension IDs, subframes, and missing origins', () => {
    expect(
      classifyMessageSender(
        {
          id: 'otherextensionid',
          url: `chrome-extension://${OWN_ID}/sidepanel.html`,
        },
        OWN_ID,
      ).kind,
    ).toBe('rejected');

    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          frameId: 2,
          origin: 'https://example.com',
          tab: { id: 42 },
        },
        OWN_ID,
      ).kind,
    ).toBe('rejected');

    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          frameId: 0,
          tab: { id: 42 },
        },
        OWN_ID,
      ).kind,
    ).toBe('rejected');

    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          url: 'https://evil.example/sidepanel.html',
        },
        OWN_ID,
      ).kind,
    ).toBe('rejected');
  });
});

describe('sanitizeDocumentText', () => {
  it('normalizes whitespace and truncates safely', () => {
    expect(sanitizeDocumentText('  Hello \n\t  World  ', 20)).toBe('Hello World');
    expect(sanitizeDocumentText('a'.repeat(50), 10)).toBe('a'.repeat(10));
  });
});
