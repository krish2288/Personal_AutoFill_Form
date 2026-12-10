import { describe, expect, it } from 'vitest';
import {
  classifyMessageSender,
  isMessageTypeAuthorizedForRole,
  isTrustedBackgroundSender,
  sanitizeDocumentText,
} from '../../src/shared/security';

const OWN_ID = 'pafaextensiontestid1234567890abcd';
const EXT_ORIGIN = `chrome-extension://${OWN_ID}`;

describe('classifyMessageSender & role authorization', () => {
  it('accepts strictly allowlisted sidepanel and dashboard entrypoints with verified origin', () => {
    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          origin: EXT_ORIGIN,
          url: `${EXT_ORIGIN}/sidepanel.html`,
        },
        OWN_ID,
      ),
    ).toEqual({
      kind: 'trusted_ui',
      role: 'sidepanel',
      senderUrl: `${EXT_ORIGIN}/sidepanel.html`,
    });

    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          url: `${EXT_ORIGIN}/dashboard.html#privacy`,
          origin: EXT_ORIGIN,
          frameId: 0,
          tab: { id: 12, url: `${EXT_ORIGIN}/dashboard.html#privacy` },
        },
        OWN_ID,
      ),
    ).toEqual({
      kind: 'trusted_ui',
      role: 'dashboard',
      senderUrl: `${EXT_ORIGIN}/dashboard.html#privacy`,
    });
  });

  it('rejects unexpected extension paths, missing/mismatched origin, and subframe extension UI', () => {
    for (const badSender of [
      {
        id: OWN_ID,
        origin: EXT_ORIGIN,
        url: `${EXT_ORIGIN}/unexpected.html`,
      },
      {
        id: OWN_ID,
        origin: EXT_ORIGIN,
        url: `${EXT_ORIGIN}/sub/sidepanel.html`,
      },
      {
        id: OWN_ID,
        url: `${EXT_ORIGIN}/sidepanel.html`,
      },
      {
        id: OWN_ID,
        origin: 'chrome-extension://anotherextensionid',
        url: `${EXT_ORIGIN}/sidepanel.html`,
      },
      {
        id: OWN_ID,
        origin: EXT_ORIGIN,
        url: `${EXT_ORIGIN}/dashboard.html`,
        frameId: 1,
        tab: { id: 12, url: `${EXT_ORIGIN}/dashboard.html` },
      },
      {
        id: OWN_ID,
        origin: EXT_ORIGIN,
        url: `${EXT_ORIGIN}/sidepanel.html`,
        frameId: 2,
      },
    ]) {
      expect(classifyMessageSender(badSender, OWN_ID).kind).toBe('rejected');
    }
  });

  it('enforces distinct message-type capabilities per UI role', () => {
    expect(isMessageTypeAuthorizedForRole('sidepanel', 'PAFA_CHECK_TAB_CONNECTION')).toBe(true);
    expect(isMessageTypeAuthorizedForRole('sidepanel', 'PAFA_OPEN_DASHBOARD')).toBe(true);
    expect(isMessageTypeAuthorizedForRole('sidepanel', 'PAFA_GET_PRIVACY_SNAPSHOT')).toBe(false);

    expect(isMessageTypeAuthorizedForRole('dashboard', 'PAFA_GET_PRIVACY_SNAPSHOT')).toBe(true);
    expect(isMessageTypeAuthorizedForRole('dashboard', 'PAFA_CHECK_TAB_CONNECTION')).toBe(false);
    expect(isMessageTypeAuthorizedForRole('dashboard', 'PAFA_OPEN_DASHBOARD')).toBe(false);
  });

  it('accepts top-level content script senders with valid origin and documentId', () => {
    expect(
      classifyMessageSender(
        {
          id: OWN_ID,
          frameId: 0,
          origin: 'https://example.com',
          documentId: 'DOC-UUID-1',
          tab: { id: 42, url: 'https://example.com/form' },
        },
        OWN_ID,
      ),
    ).toEqual({
      kind: 'content_script',
      tabId: 42,
      frameId: 0,
      origin: 'https://example.com',
      documentId: 'DOC-UUID-1',
    });
  });

  it('rejects foreign extension IDs, subframes, missing documentId, and mismatched origins', () => {
    for (const badContentSender of [
      {
        id: 'otherextensionid',
        origin: EXT_ORIGIN,
        url: `${EXT_ORIGIN}/sidepanel.html`,
      },
      {
        id: OWN_ID,
        frameId: 2,
        origin: 'https://example.com',
        documentId: 'DOC-1',
        tab: { id: 42 },
      },
      {
        id: OWN_ID,
        frameId: 0,
        origin: 'https://example.com',
        tab: { id: 42 },
      },
      {
        id: OWN_ID,
        frameId: 0,
        documentId: 'DOC-1',
        tab: { id: 42 },
      },
      {
        id: OWN_ID,
        frameId: 0,
        origin: 'https://spoof.example',
        documentId: 'DOC-1',
        url: 'https://real.example/form',
        tab: { id: 42, url: 'https://real.example/form' },
      },
      {
        id: OWN_ID,
        url: 'https://evil.example/sidepanel.html',
      },
    ]) {
      expect(classifyMessageSender(badContentSender, OWN_ID).kind).toBe('rejected');
    }
  });

  it('verifies background sender identity and rejects content-script tabs', () => {
    expect(
      isTrustedBackgroundSender(
        { id: OWN_ID, origin: EXT_ORIGIN, url: `${EXT_ORIGIN}/background.js` },
        OWN_ID,
      ),
    ).toBe(true);
    expect(isTrustedBackgroundSender({ id: OWN_ID }, OWN_ID)).toBe(true);

    expect(
      isTrustedBackgroundSender(
        { id: OWN_ID, tab: { id: 5 }, origin: 'https://example.com' },
        OWN_ID,
      ),
    ).toBe(false);
    expect(
      isTrustedBackgroundSender({ id: 'foreign-ext', origin: EXT_ORIGIN }, OWN_ID),
    ).toBe(false);
  });
});

describe('sanitizeDocumentText', () => {
  it('normalizes whitespace and truncates safely', () => {
    expect(sanitizeDocumentText('  Hello \n\t  World  ', 20)).toBe('Hello World');
    expect(sanitizeDocumentText('a'.repeat(50), 10)).toBe('a'.repeat(10));
  });
});
