import { describe, expect, it } from 'vitest';
import {
  ServiceWorkerResponseSchema,
  TrustedUiRequestSchema,
} from '../../src/shared/messages';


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
    expect(
      TrustedUiRequestSchema.parse({ type: 'PAFA_SET_THEME', mode: 'dark' }),
    ).toEqual({
      type: 'PAFA_SET_THEME',
      mode: 'dark',
    });
    expect(
      TrustedUiRequestSchema.parse({ type: 'PAFA_GET_TAB_STATUS', windowId: 7, tabId: 42 }),
    ).toEqual({
      type: 'PAFA_GET_TAB_STATUS',
      windowId: 7,
      tabId: 42,
    });
    expect(
      TrustedUiRequestSchema.parse({ type: 'PAFA_CHECK_TAB_CONNECTION', windowId: 3 }),
    ).toEqual({
      type: 'PAFA_CHECK_TAB_CONNECTION',
      windowId: 3,
    });
  });

  it('rejects malformed, unallowlisted routes, or extra keys on trusted UI requests', () => {
    expect(TrustedUiRequestSchema.safeParse(null).success).toBe(false);
    expect(TrustedUiRequestSchema.safeParse({ type: 'PAFA_FILL_ALL' }).success).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_GET_TAB_STATUS',
        windowId: -1,
      }).success,
    ).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_CHECK_TAB_CONNECTION',
        windowId: '1',
      }).success,
    ).toBe(false);
    expect(
      TrustedUiRequestSchema.safeParse({
        type: 'PAFA_CHECK_TAB_CONNECTION',
        tabId: 1.5,
      }).success,
    ).toBe(false);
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

  it.each(['PAFA_CONTENT_ACK', 'PAFA_PING_CONTENT', 'PAFA_PROBE_LIVENESS', 'PAFA_TAB_CONTEXT_CHANGED'])(
    'rejects retired message type %s', type => {
      expect(TrustedUiRequestSchema.safeParse({ type }).success).toBe(false);
    },
  );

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
