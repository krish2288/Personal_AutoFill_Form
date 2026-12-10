import { describe, expect, it } from 'vitest';
import {
  BackgroundToContentMessageSchema,
  ContentScriptMessageSchema,
  ServiceWorkerResponseSchema,
  TrustedUiRequestSchema,
} from '../../src/shared/messages';

const OP_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NONCE = '11111111-1111-4111-8111-111111111111';

describe('message schemas', () => {
  it('accepts valid trusted UI requests with strict route allowlist', () => {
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
    expect(
      TrustedUiRequestSchema.parse({ type: 'PAFA_OPEN_DASHBOARD', route: 'answer-bank' }),
    ).toEqual({
      type: 'PAFA_OPEN_DASHBOARD',
      route: 'answer-bank',
    });
    expect(TrustedUiRequestSchema.parse({ type: 'PAFA_SET_THEME', mode: 'dark' })).toEqual({
      type: 'PAFA_SET_THEME',
      mode: 'dark',
    });
  });

  it('rejects malformed, unallowlisted routes, or extra keys on trusted UI requests', () => {
    expect(TrustedUiRequestSchema.safeParse(null).success).toBe(false);
    expect(TrustedUiRequestSchema.safeParse({ type: 'PAFA_FILL_ALL' }).success).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_OPEN_DASHBOARD',
        route: 'https://evil.example',
      }).success,
    ).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_OPEN_DASHBOARD',
        route: '../settings',
      }).success,
    ).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_GET_TAB_STATUS',
        unexpectedExtra: true,
      }).success,
    ).toBe(false);
  });

  it('validates content script operation-bound handshake messages strictly', () => {
    const valid = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_CONTENT_ACK',
      operationId: OP_ID,
      nonce: NONCE,
      origin: 'https://example.com',
      title: 'Example Form',
      readyState: 'complete',
      visibilityState: 'visible',
    });
    expect(valid.success).toBe(true);

    const missingOperationId = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_CONTENT_ACK',
      nonce: NONCE,
      origin: 'https://example.com',
      title: 'Example Form',
      readyState: 'complete',
      visibilityState: 'visible',
    });
    expect(missingOperationId.success).toBe(false);

    const extraField = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_CONTENT_ACK',
      operationId: OP_ID,
      nonce: NONCE,
      origin: 'https://example.com',
      title: 'Example Form',
      readyState: 'complete',
      visibilityState: 'visible',
      spoofTabId: 99,
    });
    expect(extraField.success).toBe(false);

    const privilegedAttempt = ContentScriptMessageSchema.safeParse({
      type: 'PAFA_OPEN_DASHBOARD',
    });
    expect(privilegedAttempt.success).toBe(false);
  });

  it('validates BackgroundToContentMessageSchema strictly', () => {
    expect(
      BackgroundToContentMessageSchema.safeParse({
        type: 'PAFA_PING_CONTENT',
        operationId: OP_ID,
        nonce: NONCE,
        expectedOrigin: 'https://example.com',
        expectedDocumentId: 'doc-123',
        issuedAt: 1000,
        expiresAt: 6000,
      }).success,
    ).toBe(true);

    expect(
      BackgroundToContentMessageSchema.safeParse({
        type: 'PAFA_PROBE_LIVENESS',
        expectedDocumentId: 'doc-123',
      }).success,
    ).toBe(true);
  });

  it('validates ServiceWorkerResponse union payloads', () => {
    expect(
      ServiceWorkerResponseSchema.safeParse({
        ok: false,
        code: 'STORAGE_ISOLATION_FAILED',
        message: 'Required storage isolation API unavailable',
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
