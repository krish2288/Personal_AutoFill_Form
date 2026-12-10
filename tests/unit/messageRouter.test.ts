import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleRuntimeMessage } from '../../src/background/messageRouter';
import { getThemePreference, setThemePreference } from '../../src/shared/storage';

function mockTabsQuery(tabs: Array<Partial<globalThis.Browser.tabs.Tab>>): void {
  vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
    (() => Promise.resolve(tabs as globalThis.Browser.tabs.Tab[])) as unknown as typeof fakeBrowser.tabs.query,
  );
}

describe('background messageRouter & storage', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it('persists and retrieves UI theme preference cleanly', async () => {
    expect(await getThemePreference()).toBe('system');
    await setThemePreference('dark');
    expect(await getThemePreference()).toBe('dark');
  });

  it('rejects messages from unauthorized extension IDs', async () => {
    const response = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS' },
      { id: 'untrusted-ext', url: 'https://example.com' },
    );
    expect(response).toEqual({
      ok: false,
      code: 'UNAUTHORIZED_SENDER',
      message: 'Sender extension ID mismatch.',
    });
  });

  it('rejects content scripts attempting privileged UI requests', async () => {
    const response = await handleRuntimeMessage(
      { type: 'PAFA_OPEN_DASHBOARD' },
      {
        id: fakeBrowser.runtime.id,
        frameId: 0,
        origin: 'https://example.com',
        tab: { id: 10, url: 'https://example.com' },
      },
    );
    expect(response).toEqual({
      ok: false,
      code: 'INVALID_PAYLOAD',
      message: 'Rejected malformed or unauthorized content-script message.',
    });
  });

  it('returns needs_gesture when activeTab URL is unavailable', async () => {
    mockTabsQuery([
      { id: 7, index: 0, pinned: false, highlighted: true, windowId: 1, active: true, incognito: false },
    ]);

    const response = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      {
        id: fakeBrowser.runtime.id,
        url: `chrome-extension://${fakeBrowser.runtime.id}/sidepanel.html`,
      },
    );

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.status?.state).toBe('needs_gesture');
    }
  });

  it('returns restricted when active tab is chrome://extensions', async () => {
    mockTabsQuery([
      {
        id: 8,
        url: 'chrome://extensions',
        index: 0,
        pinned: false,
        highlighted: true,
        windowId: 1,
        active: true,
        incognito: false,
      },
    ]);

    const response = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      {
        id: fakeBrowser.runtime.id,
        url: `chrome-extension://${fakeBrowser.runtime.id}/sidepanel.html`,
      },
    );

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.status?.state).toBe('restricted');
    }
  });

  it('completes verified round-trip handshake when activeTab script executes cleanly', async () => {
    const tabId = 99;
    const origin = 'https://forms.example.test';
    mockTabsQuery([
      {
        id: tabId,
        url: `${origin}/intake`,
        index: 0,
        pinned: false,
        highlighted: true,
        windowId: 1,
        active: true,
        incognito: false,
      },
    ]);

    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(
      (() => Promise.resolve([])) as unknown as typeof fakeBrowser.scripting.executeScript,
    );
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (async (_tid: number, msg: unknown) => {
        const payload = msg as { nonce: string; expectedOrigin: string };
        const ackRes = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            nonce: payload.nonce,
            origin: payload.expectedOrigin,
            title: 'Intake Form',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: fakeBrowser.runtime.id,
            frameId: 0,
            origin: payload.expectedOrigin,
            tab: { id: tabId, url: `${origin}/intake` },
          },
        );
        return { ok: ackRes.ok };
      }) as unknown as typeof fakeBrowser.tabs.sendMessage,
    );

    const response = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      {
        id: fakeBrowser.runtime.id,
        url: `chrome-extension://${fakeBrowser.runtime.id}/sidepanel.html`,
      },
    );

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.status?.state).toBe('connected');
      if (response.status?.state === 'connected') {
        expect(response.status.report.origin).toBe(origin);
        expect(response.status.report.title).toBe('Intake Form');
        expect(response.status.report.roundTripVerified).toBe(true);
      }
    }
  });

  it('rejects forged PAFA_CONTENT_ACK with wrong nonce', async () => {
    const response = await handleRuntimeMessage(
      {
        type: 'PAFA_CONTENT_ACK',
        nonce: '22222222-2222-4222-8222-222222222222',
        origin: 'https://evil.example',
        title: 'Spoofed',
        readyState: 'complete',
        visibilityState: 'visible',
      },
      {
        id: fakeBrowser.runtime.id,
        frameId: 0,
        origin: 'https://evil.example',
        tab: { id: 555 },
      },
    );

    expect(response).toEqual({
      ok: false,
      code: 'UNAUTHORIZED_SENDER',
      message: 'Content-script handshake token or origin did not match active challenge.',
    });
  });

  it('returns privacy snapshot matching Phase 1 policy', async () => {
    vi.spyOn(fakeBrowser.permissions, 'getAll').mockImplementation(
      (() =>
        Promise.resolve({
          permissions: ['activeTab', 'scripting', 'storage', 'sidePanel'],
          origins: [],
        })) as unknown as typeof fakeBrowser.permissions.getAll,
    );
    vi.spyOn(fakeBrowser.runtime, 'getManifest').mockReturnValue({
      manifest_version: 3,
      name: 'Personal Auto Fill Assistance',
      version: '0.1.0',
      minimum_chrome_version: '120',
    });

    const response = await handleRuntimeMessage(
      { type: 'PAFA_GET_PRIVACY_SNAPSHOT' },
      {
        id: fakeBrowser.runtime.id,
        url: `chrome-extension://${fakeBrowser.runtime.id}/dashboard.html`,
      },
    );

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.privacy).toEqual({
        permissions: ['activeTab', 'scripting', 'sidePanel', 'storage'],
        origins: [],
        storageAccessLevelEnforced: expect.any(Boolean),
        minimumChromeVersion: '120',
        vaultStatus: 'not_implemented_phase_2',
      });
    }
  });
});
