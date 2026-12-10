import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleTabUpdated } from '../../src/background/lifecycle';
import { handleRuntimeMessage, runConnectionCheck } from '../../src/background/messageRouter';
import {
  getPendingOperation,
  getThemePreference,
  resetStorageIsolationState,
  setThemePreference,
} from '../../src/shared/storage';

type StorageWithAccessLevel = {
  setAccessLevel?: (options: { accessLevel: string }) => Promise<void>;
};

const EXT_ID = fakeBrowser.runtime.id;
const EXT_ORIGIN = `chrome-extension://${EXT_ID}`;
const SIDEPANEL_SENDER = {
  id: EXT_ID,
  origin: EXT_ORIGIN,
  url: `${EXT_ORIGIN}/sidepanel.html`,
};
const DASHBOARD_SENDER = {
  id: EXT_ID,
  origin: EXT_ORIGIN,
  frameId: 0,
  tab: { id: 2, url: `${EXT_ORIGIN}/dashboard.html` },
  url: `${EXT_ORIGIN}/dashboard.html`,
};

function mockTabsQuery(tabs: Array<Partial<globalThis.Browser.tabs.Tab>>): void {
  vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
    (() => Promise.resolve(tabs as globalThis.Browser.tabs.Tab[])) as unknown as typeof fakeBrowser.tabs.query,
  );
}

function attachAccessLevelMocks(options?: {
  localRejects?: boolean;
  sessionRejects?: boolean;
  localDelayMs?: number;
}): void {
  (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
    .fn()
    .mockImplementation(async () => {
      if (options?.localDelayMs) {
        await new Promise((r) => setTimeout(r, options.localDelayMs));
      }
      if (options?.localRejects) {
        throw new Error('local setAccessLevel denied');
      }
    });
  (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = vi
    .fn()
    .mockImplementation(async () => {
      if (options?.sessionRejects) {
        throw new Error('session setAccessLevel denied');
      }
    });
}

describe('background messageRouter & security hardening (Phase 1.1)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    resetStorageIsolationState();
    attachAccessLevelMocks();
  });

  it('persists and retrieves UI theme preference via fail-closed storage gate', async () => {
    expect(await getThemePreference()).toBe('system');
    await setThemePreference('dark');
    expect(await getThemePreference()).toBe('dark');

    const getRes = await handleRuntimeMessage({ type: 'PAFA_GET_THEME' }, SIDEPANEL_SENDER);
    expect(getRes).toEqual({ ok: true, theme: 'dark' });

    const setRes = await handleRuntimeMessage(
      { type: 'PAFA_SET_THEME', mode: 'light' },
      DASHBOARD_SENDER,
    );
    expect(setRes).toEqual({ ok: true, theme: 'light' });
  });

  it('blocks protected runtime operations fail-closed when TRUSTED_CONTEXTS enforcement fails or is unavailable', async () => {
    attachAccessLevelMocks({ localRejects: true });

    const blockedTabStatus = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS' },
      SIDEPANEL_SENDER,
    );
    expect(blockedTabStatus).toMatchObject({
      ok: false,
      code: 'STORAGE_ISOLATION_FAILED',
    });

    const blockedCheck = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      SIDEPANEL_SENDER,
    );
    expect(blockedCheck).toMatchObject({
      ok: false,
      code: 'STORAGE_ISOLATION_FAILED',
    });

    // Privacy snapshot must NEVER claim TRUSTED_CONTEXTS is active when enforcement failed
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

    const snapshotRes = await handleRuntimeMessage(
      { type: 'PAFA_GET_PRIVACY_SNAPSHOT' },
      DASHBOARD_SENDER,
    );
    expect(snapshotRes.ok).toBe(true);
    if (snapshotRes.ok && snapshotRes.privacy) {
      expect(snapshotRes.privacy.storageAccessLevelEnforced).toBe(false);
      expect(snapshotRes.privacy.storageIsolation.state).toBe('failed');
      expect(snapshotRes.privacy.storageIsolation.localEnforced).toBe(false);
      expect(snapshotRes.privacy.storageIsolation.sessionEnforced).toBe(true);
    }
  });

  it('serializes messages arriving before slow storage isolation finishes', async () => {
    attachAccessLevelMocks({ localDelayMs: 25 });
    mockTabsQuery([
      {
        id: 11,
        url: 'https://example.com',
        index: 0,
        pinned: false,
        highlighted: true,
        windowId: 1,
        active: true,
        incognito: false,
      },
    ]);

    const [r1, r2] = await Promise.all([
      handleRuntimeMessage({ type: 'PAFA_GET_TAB_STATUS' }, SIDEPANEL_SENDER),
      handleRuntimeMessage({ type: 'PAFA_GET_THEME' }, DASHBOARD_SENDER),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2).toEqual({ ok: true, theme: 'system' });
  });

  it('rejects unauthorized senders, unexpected extension paths, and cross-role privilege escalation (CX-P1-05)', async () => {
    const foreign = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS' },
      { id: 'untrusted-ext', url: 'https://example.com' },
    );
    expect(foreign).toEqual({
      ok: false,
      code: 'UNAUTHORIZED_SENDER',
      message: 'Sender extension ID mismatch.',
    });

    const unexpectedPath = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      {
        id: EXT_ID,
        origin: EXT_ORIGIN,
        url: `${EXT_ORIGIN}/unexpected.html`,
      },
    );
    expect(unexpectedPath.ok).toBe(false);
    if (!unexpectedPath.ok) {
      expect(unexpectedPath.code).toBe('UNAUTHORIZED_SENDER');
    }

    const dashboardEscalation = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      DASHBOARD_SENDER,
    );
    expect(dashboardEscalation.ok).toBe(false);
    if (!dashboardEscalation.ok) {
      expect(dashboardEscalation.code).toBe('UNAUTHORIZED_SENDER');
    }

    const sidepanelPrivacyEscalation = await handleRuntimeMessage(
      { type: 'PAFA_GET_PRIVACY_SNAPSHOT' },
      SIDEPANEL_SENDER,
    );
    expect(sidepanelPrivacyEscalation.ok).toBe(false);
    if (!sidepanelPrivacyEscalation.ok) {
      expect(sidepanelPrivacyEscalation.code).toBe('UNAUTHORIZED_SENDER');
    }

    const invalidRoute = await handleRuntimeMessage(
      { type: 'PAFA_OPEN_DASHBOARD', route: '../secret' },
      SIDEPANEL_SENDER,
    );
    expect(invalidRoute).toEqual({
      ok: false,
      code: 'INVALID_PAYLOAD',
      message: 'Malformed request from extension UI.',
    });

    const contentScriptUiAttempt = await handleRuntimeMessage(
      { type: 'PAFA_OPEN_DASHBOARD' },
      {
        id: EXT_ID,
        frameId: 0,
        documentId: 'DOC-1',
        origin: 'https://example.com',
        tab: { id: 10, url: 'https://example.com' },
      },
    );
    expect(contentScriptUiAttempt).toEqual({
      ok: false,
      code: 'INVALID_PAYLOAD',
      message: 'Rejected malformed or unauthorized content-script message.',
    });
  });

  it('completes operation-scoped document-bound handshake and rejects wrong tab/frame/document/nonce/replay (CX-P1-02)', async () => {
    const tabId = 99;
    const origin = 'https://forms.example.test';
    const docId = 'DOC-UUID-99';
    const tabObj: Partial<globalThis.Browser.tabs.Tab> = {
      id: tabId,
      url: `${origin}/intake`,
      index: 0,
      pinned: false,
      highlighted: true,
      windowId: 1,
      active: true,
      incognito: false,
    };

    mockTabsQuery([tabObj]);
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(
      (() => Promise.resolve(tabObj as globalThis.Browser.tabs.Tab)) as unknown as typeof fakeBrowser.tabs.get,
    );
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(
      (() =>
        Promise.resolve([
          { frameId: 0, documentId: docId, result: undefined },
        ])) as unknown as typeof fakeBrowser.scripting.executeScript,
    );

    let capturedOpId = '';
    let capturedNonce = '';
    let replayAttemptResult: unknown;
    let wrongDocResult: unknown;
    let wrongTabResult: unknown;
    let wrongFrameResult: unknown;
    let wrongNonceResult: unknown;

    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (async (_tid: number, msg: unknown, options?: { frameId?: number; documentId?: string }) => {
        const payload = msg as {
          type: string;
          operationId?: string;
          nonce?: string;
          expectedOrigin?: string;
          expectedDocumentId?: string;
        };
        if (payload.type === 'PAFA_PROBE_LIVENESS') {
          return { alive: true, origin, url: `${origin}/intake` };
        }
        expect(options).toEqual({ frameId: 0, documentId: docId });
        capturedOpId = payload.operationId!;
        capturedNonce = payload.nonce!;

        wrongTabResult = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: capturedOpId,
            nonce: capturedNonce,
            origin,
            title: 'Wrong Tab',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: docId,
            origin,
            tab: { id: tabId + 1, url: `${origin}/intake` },
          },
        );

        wrongFrameResult = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: capturedOpId,
            nonce: capturedNonce,
            origin,
            title: 'Subframe',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 2,
            documentId: docId,
            origin,
            tab: { id: tabId, url: `${origin}/intake` },
          },
        );

        wrongDocResult = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: capturedOpId,
            nonce: capturedNonce,
            origin,
            title: 'Wrong Doc',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: 'DOC-OTHER',
            origin,
            tab: { id: tabId, url: `${origin}/intake` },
          },
        );

        wrongNonceResult = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: capturedOpId,
            nonce: '22222222-2222-4222-8222-222222222222',
            origin,
            title: 'Wrong Nonce',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: docId,
            origin,
            tab: { id: tabId, url: `${origin}/intake` },
          },
        );

        // Genuine matching ACK (accepted exactly once)
        const validAck = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: capturedOpId,
            nonce: capturedNonce,
            origin,
            title: 'Intake Form',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: docId,
            origin,
            tab: { id: tabId, url: `${origin}/intake` },
          },
        );

        // Duplicate ACK on same operation must be rejected
        replayAttemptResult = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: capturedOpId,
            nonce: capturedNonce,
            origin,
            title: 'Duplicate Replay',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: docId,
            origin,
            tab: { id: tabId, url: `${origin}/intake` },
          },
        );

        return { ok: validAck.ok };
      }) as unknown as typeof fakeBrowser.tabs.sendMessage,
    );

    const response = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      SIDEPANEL_SENDER,
    );

    expect(wrongTabResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED_SENDER' });
    expect(wrongFrameResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED_SENDER' });
    expect(wrongDocResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED_SENDER' });
    expect(wrongNonceResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED_SENDER' });
    expect(replayAttemptResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED_SENDER' });

    expect(response.ok).toBe(true);
    if (response.ok && response.status?.state === 'connected') {
      expect(response.status.report.operationId).toBe(capturedOpId);
      expect(response.status.report.documentId).toBe(docId);
      expect(response.status.report.url).toBe(`${origin}/intake`);
      expect(response.status.report.origin).toBe(origin);
      expect(response.status.report.title).toBe('Intake Form');
      expect(response.status.report.roundTripVerified).toBe(true);
    }

    // Replaying after operation is consumed must also fail
    const postConsumeReplay = await handleRuntimeMessage(
      {
        type: 'PAFA_CONTENT_ACK',
        operationId: capturedOpId,
        nonce: capturedNonce,
        origin,
        title: 'Post-Consume Replay',
        readyState: 'complete',
        visibilityState: 'visible',
      },
      {
        id: EXT_ID,
        frameId: 0,
        documentId: docId,
        origin,
        tab: { id: tabId, url: `${origin}/intake` },
      },
    );
    expect(postConsumeReplay).toMatchObject({ ok: false, code: 'UNAUTHORIZED_SENDER' });
    expect((await getPendingOperation(capturedOpId))?.status).toBe('consumed');
  });

  it('rejects missing documentId from executeScript and enforces handshake timeout', async () => {
    const tabId = 105;
    const tabObj: Partial<globalThis.Browser.tabs.Tab> = {
      id: tabId,
      url: 'https://forms.example.test/step1',
      index: 0,
      pinned: false,
      highlighted: true,
      windowId: 1,
      active: true,
      incognito: false,
    };
    mockTabsQuery([tabObj]);
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(
      (() => Promise.resolve(tabObj as globalThis.Browser.tabs.Tab)) as unknown as typeof fakeBrowser.tabs.get,
    );

    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(
      (() => Promise.resolve([])) as unknown as typeof fakeBrowser.scripting.executeScript,
    );
    const missingDocRes = await runConnectionCheck(tabId);
    expect(missingDocRes).toMatchObject({
      state: 'error',
      reasonCode: 'INJECTION_FAILED',
    });

    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(
      (() =>
        Promise.resolve([
          { frameId: 0, documentId: 'DOC-TIMEOUT', result: undefined },
        ])) as unknown as typeof fakeBrowser.scripting.executeScript,
    );
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (() => new Promise(() => undefined)) as unknown as typeof fakeBrowser.tabs.sendMessage,
    );

    const timeoutRes = await runConnectionCheck(tabId, { timeoutMs: 25 });
    expect(timeoutRes).toMatchObject({
      state: 'error',
      reasonCode: 'CONTENT_SCRIPT_TIMEOUT',
    });
  });

  it('isolates concurrent tab operations and prevents slower superseded checks from overwriting newer results (CX-P1-03)', async () => {
    const originA = 'https://alpha.example';
    const originB = 'https://beta.example';
    const tab1: Partial<globalThis.Browser.tabs.Tab> = {
      id: 201,
      url: `${originA}/form`,
      index: 0,
      pinned: false,
      highlighted: true,
      windowId: 1,
      active: true,
      incognito: false,
    };
    const tab2: Partial<globalThis.Browser.tabs.Tab> = {
      id: 202,
      url: `${originB}/form`,
      index: 1,
      pinned: false,
      highlighted: false,
      windowId: 1,
      active: false,
      incognito: false,
    };

    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(
      (async (tid: number) =>
        (tid === 201 ? tab1 : tab2) as globalThis.Browser.tabs.Tab) as typeof fakeBrowser.tabs.get,
    );
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(
      (async (details: { target: { tabId: number } }) => [
        { frameId: 0, documentId: `DOC-${details.target.tabId}`, result: undefined },
      ]) as unknown as typeof fakeBrowser.scripting.executeScript,
    );

    let releaseSlowOp!: () => void;
    let firstTab201Call = true;

    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (async (tid: number, msg: unknown) => {
        const payload = msg as {
          type: string;
          operationId: string;
          nonce: string;
          expectedOrigin: string;
          expectedDocumentId: string;
        };
        if (payload.type === 'PAFA_PROBE_LIVENESS') {
          return {
            alive: true,
            origin: tid === 201 ? originA : originB,
            url: tid === 201 ? tab1.url : tab2.url,
          };
        }

        if (tid === 201 && firstTab201Call) {
          firstTab201Call = false;
          await new Promise<void>((res) => {
            releaseSlowOp = res;
          });
          // Slow operation finishes late with failure after newer check already succeeded
          throw new Error('Slow op failed late');
        }

        const ack = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: payload.operationId,
            nonce: payload.nonce,
            origin: payload.expectedOrigin,
            title: tid === 201 ? 'Fast Alpha' : 'Concurrent Beta',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: payload.expectedDocumentId,
            origin: payload.expectedOrigin,
            tab: { id: tid, url: `${payload.expectedOrigin}/form` },
          },
        );
        return { ok: ack.ok };
      }) as unknown as typeof fakeBrowser.tabs.sendMessage,
    );

    // Start slow op on tab 201, then rapid second op on 201 + concurrent op on tab 202
    const slowPromise = runConnectionCheck(201);
    await new Promise((r) => setTimeout(r, 10));
    const [fast201, concurrent202] = await Promise.all([
      runConnectionCheck(201),
      runConnectionCheck(202),
    ]);

    expect(fast201.state).toBe('connected');
    expect(concurrent202.state).toBe('connected');

    releaseSlowOp();
    const slowOutcome = await slowPromise;
    expect(slowOutcome).toMatchObject({
      state: 'error',
      reasonCode: 'OPERATION_SUPERSEDED',
    });

    // Latest verified status for tab 201 MUST NOT be overwritten by late failing slow op
    mockTabsQuery([tab1]);
    const finalStatusRes = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS' },
      SIDEPANEL_SENDER,
    );
    expect(finalStatusRes.ok).toBe(true);
    if (finalStatusRes.ok) {
      expect(finalStatusRes.status?.state).toBe('connected');
      if (finalStatusRes.status?.state === 'connected') {
        expect(finalStatusRes.status.report.title).toBe('Fast Alpha');
      }
    }
  });

  it('invalidates stale connected state immediately on same-origin navigation and dead document reload (CX-P1-04)', async () => {
    const tabId = 301;
    const origin = 'https://sameorigin.example';
    let currentUrl = `${origin}/form-a`;

    const makeTab = () =>
      ({
        id: tabId,
        url: currentUrl,
        index: 0,
        pinned: false,
        highlighted: true,
        windowId: 1,
        active: true,
        incognito: false,
      }) as globalThis.Browser.tabs.Tab;

    mockTabsQuery([makeTab()]);
    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
      (() => Promise.resolve([makeTab()])) as unknown as typeof fakeBrowser.tabs.query,
    );
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(
      (() => Promise.resolve(makeTab())) as unknown as typeof fakeBrowser.tabs.get,
    );
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(
      (() =>
        Promise.resolve([
          { frameId: 0, documentId: 'DOC-FORM-A', result: undefined },
        ])) as unknown as typeof fakeBrowser.scripting.executeScript,
    );
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (async (_tid: number, msg: unknown) => {
        const payload = msg as { type: string; operationId?: string; nonce?: string };
        if (payload.type === 'PAFA_PROBE_LIVENESS') {
          return { alive: currentUrl === `${origin}/form-a`, origin, url: currentUrl };
        }
        const ack = await handleRuntimeMessage(
          {
            type: 'PAFA_CONTENT_ACK',
            operationId: payload.operationId!,
            nonce: payload.nonce!,
            origin,
            title: 'Form A',
            readyState: 'complete',
            visibilityState: 'visible',
          },
          {
            id: EXT_ID,
            frameId: 0,
            documentId: 'DOC-FORM-A',
            origin,
            tab: { id: tabId, url: currentUrl },
          },
        );
        return { ok: ack.ok };
      }) as unknown as typeof fakeBrowser.tabs.sendMessage,
    );

    const checkRes = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION' },
      SIDEPANEL_SENDER,
    );
    expect(checkRes.ok && checkRes.status?.state).toBe('connected');

    // Navigate same-origin from /form-a -> /form-b
    currentUrl = `${origin}/form-b`;
    await handleTabUpdated(tabId, { status: 'loading', url: currentUrl }, makeTab());

    const afterNavStatus = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS' },
      SIDEPANEL_SENDER,
    );
    expect(afterNavStatus.ok).toBe(true);
    if (afterNavStatus.ok) {
      expect(afterNavStatus.status?.state).toBe('idle');
    }
  });
});
