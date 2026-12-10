import { describe, expect, it } from 'vitest';
import {
  ContentScriptMessageSchema,
  ServiceWorkerResponseSchema,
  TrustedUiRequestSchema,
} from '../../src/shared/messages';

describe('message schemas', () => {
  it('accepts valid trusted UI requests', () => {
    expect(TrustedUiRequestSchema.parse({ type: 'PAFA_GET_TAB_STATUS' })).toEqual({
      type: 'PAFA_GET_TAB_STATUS',
    });
    expect(TrustedUiRequestSchema.parse({ type: 'PAFA_CHECK_TAB_CONNECTION' })).toEqual({
      type: 'PAFA_CHECK_TAB_CONNECTION',
    });
    expect(
      TrustedUiRequestSchema.parse({ type: 'PAFA_OPEN_DASHBOARD', route: 'privacy' }),
    ).toEqual({
      type: 'PAFA_OPEN_DASHBOARD',
      route: 'privacy',
    });
  });

  it('rejects malformed or unknown trusted UI requests', () => {
    expect(TrustedUiRequestSchema.safeParse(null).success).toBe(false);
    expect(TrustedUiRequestSchema.safeParse({ type: 'PAFA_FILL_ALL' }).success).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_OPEN_DASHBOARD',
        route: 'x'.repeat(100),
      }).success,
    ).toBe(false);
  });

  it('validates content script handshake messages strictly', () => {
    const valid = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_CONTENT_ACK',
      nonce: '11111111-1111-4111-8111-111111111111',
      origin: 'https://example.com',
      title: 'Example Form',
      readyState: 'complete',
      visibilityState: 'visible',
    });
    expect(valid.success).toBe(true);

    const badNonce = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_CONTENT_ACK',
      nonce: 'not-a-uuid',
      origin: 'https://example.com',
      title: 'Example Form',
      readyState: 'complete',
      visibilityState: 'visible',
    });
    expect(badNonce.success).toBe(false);

    const privilegedAttempt = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_OPEN_DASHBOARD',
    });
    expect(privilegedAttempt.success).toBe(false);
  });

  it('validates ServiceWorkerResponse union payloads', () => {
    expect(
      ServiceWorkerResponseSchema.safeParse({
        ok: false,
        code: 'RESTRICTED_URL',
        message: 'Restricted browser URL',
      }).success,
    ).toBe(true);
    expect(
      ServiceWorkerResponseSchema.safeParse({
        ok: false,
        code: 'UNKNOWN_CODE',
        message: 'bad',
      }).success,
    ).toBe(false);
  });
});
