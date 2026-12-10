import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { browser } from 'wxt/browser';
import {
  computeTabStatus,
  invalidateTab,
  runConnectionCheck,
} from '../../src/background/connections';
import { handleActionClicked, handleTabUpdated } from '../../src/background/lifecycle';
import { handleRuntimeMessage } from '../../src/background/messageRouter';
import {
  getAuthorizedTab,
  getLaunchDiagnostic,
  recordAuthorizedTab,
  resetStorageIsolationState,
  SESSION_AUTH_CHANGED_KEY,
  SESSION_CONNECTION_CHANGED_KEY,
} from '../../src/shared/storage';

type StorageWithAccessLevel = {
  setAccessLevel?: (options: { accessLevel: string }) => Promise<void>;
};

type MinimalTab = {
  id: number;
  windowId: number;
  url?: string;
  active?: boolean;
};

function enableStorageIsolationMocks(): void {
  (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
    .fn()
    .mockResolvedValue(undefined);
  (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = vi
    .fn()
    .mockResolvedValue(undefined);
}

function sidepanelSender() {
  return {
    id: fakeBrowser.runtime.id,
    origin: `chrome-extension://${fakeBrowser.runtime.id}`,
    url: `chrome-extension://${fakeBrowser.runtime.id}/sidepanel.html`,
  };
}

function makeTab(tab: MinimalTab) {
  return {
    id: tab.id,
    windowId: tab.windowId,
    url: tab.url,
    active: tab.active ?? true,
    index: 0,
    highlighted: true,
    pinned: false,
    incognito: false,
  };
}

function stubTabs(tabsList: MinimalTab[]) {
  const fullTabs = tabsList.map(makeTab);
  const querySpy = vi.spyOn(browser.tabs, 'query').mockImplementation((async (queryInfo: {
    windowId?: number;
    active?: boolean;
  }) => {
    return fullTabs.filter((tab) => {
      if (queryInfo.windowId !== undefined && tab.windowId !== queryInfo.windowId) return false;
      if (queryInfo.active !== undefined && tab.active !== queryInfo.active) return false;
      return true;
    });
  }) as never);

  const getSpy = vi.spyOn(browser.tabs, 'get').mockImplementation((async (tabId: number) => {
    const found = fullTabs.find((tab) => tab.id === tabId);
    if (!found) throw new Error(`No tab with id: ${tabId}.`);
    return found;
  }) as never);

  return { querySpy, getSpy };
}

describe('Phase 1.3 toolbar authorization sync, window/tab binding, and Chrome scripting enforcement', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    resetStorageIsolationState();
    enableStorageIsolationMocks();
    invalidateTab(10);
    invalidateTab(11);
    invalidateTab(20);
  });

  it('calls sidePanel.open synchronously before awaiting storage and notifies session without runtime.sendMessage', async () => {
    const callOrder: string[] = [];
    const sendSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const openSpy = vi.fn().mockImplementation(async () => {
      callOrder.push('sidePanel.open');
    });
    (browser as unknown as { sidePanel?: { open: typeof openSpy } }).sidePanel = {
      open: openSpy,
    };

    const origSessionSet = fakeBrowser.storage.session.set.bind(fakeBrowser.storage.session);
    vi.spyOn(browser.storage.session, 'set').mockImplementation(async (items) => {
      callOrder.push('storage.session.set');
      await origSessionSet(items);
    });

    await handleActionClicked({
      id: 10,
      windowId: 5,
      url: 'https://forms.example.com/apply',
    });

    expect(callOrder[0]).toBe('sidePanel.open');
    expect(openSpy).toHaveBeenCalledWith({ windowId: 5 });
    expect(sendSpy).not.toHaveBeenCalled();

    const authRecord = await getAuthorizedTab(10);
    expect(authRecord).toMatchObject({
      tabId: 10,
      windowId: 5,
      origin: 'https://forms.example.com',
    });

    const sessionData = await fakeBrowser.storage.session.get(SESSION_AUTH_CHANGED_KEY);
    expect(sessionData[SESSION_AUTH_CHANGED_KEY]).toMatchObject({
      tabId: 10,
      windowId: 5,
    });
  });

  it('publishes authorization change even when tab.url is unavailable and clears cached needs_gesture', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);
    (browser as unknown as { sidePanel?: { open: () => Promise<void> } }).sidePanel = {
      open: vi.fn().mockResolvedValue(undefined),
    };

    const currentTabs: MinimalTab[] = [
      { id: 10, windowId: 1, url: 'https://forms.example.com/apply' },
    ];
    vi.spyOn(browser.tabs, 'query').mockImplementation((async () => currentTabs.map(makeTab)) as never);

    vi.spyOn(browser.scripting, 'executeScript').mockRejectedValueOnce(
      new Error(
        'Cannot access contents of the page. Extension manifest must request permission to access the respective host.',
      ),
    );
    const denied = await runConnectionCheck({ windowId: 1 });
    expect(denied.state).toBe('needs_gesture');

    // Toolbar click without tab.url still publishes authorization signal and clears cached needs_gesture
    await handleActionClicked({ id: 10, windowId: 1 });

    const signal = await fakeBrowser.storage.session.get(SESSION_AUTH_CHANGED_KEY);
    expect(signal[SESSION_AUTH_CHANGED_KEY]).toMatchObject({
      tabId: 10,
      windowId: 1,
    });

    const recovered = await computeTabStatus({ windowId: 1 });
    expect(recovered).toMatchObject({
      state: 'idle',
      tabId: 10,
    });
  });

  it('records sanitized launch diagnostic if sidePanel.open rejects', async () => {
    (browser as unknown as { sidePanel?: { open: () => Promise<void> } }).sidePanel = {
      open: vi
        .fn()
        .mockRejectedValue(new Error('sidePanel.open() may only be called in response to a user gesture.')),
    };

    await handleActionClicked({
      id: 10,
      windowId: 2,
      url: 'https://forms.example.com',
    });

    const diag = await getLaunchDiagnostic();
    expect(diag).not.toBeNull();
    expect(diag?.message).toBe('Unable to open PAFA Side Panel automatically: A user gesture is required.');
  });

  it('handles first-launch initialization race without stale needs_gesture winning over new grant', async () => {
    let releaseLocal!: () => void;
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseLocal = resolve;
        }),
    );

    stubTabs([{ id: 10, windowId: 1, url: 'https://forms.example.com/start' }]);
    (browser as unknown as { sidePanel?: { open: () => Promise<void> } }).sidePanel = {
      open: vi.fn().mockResolvedValue(undefined),
    };

    const statusPromise = handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS', windowId: 1 },
      sidepanelSender(),
    );
    const clickPromise = handleActionClicked({
      id: 10,
      windowId: 1,
      url: 'https://forms.example.com/start',
    });

    releaseLocal();
    const [initialRes] = await Promise.all([statusPromise, clickPromise]);
    expect(initialRes).toMatchObject({ ok: true, status: { state: 'idle', tabId: 10 } });
    expect(await getAuthorizedTab(10)).toMatchObject({ tabId: 10, windowId: 1 });
  });

  it('binds queries strictly to owning windowId, rejects cross-window tab targeting, and never falls back across windows', async () => {
    const { querySpy, getSpy } = stubTabs([{ id: 10, windowId: 1, url: 'https://win1.example/' }]);
    const executeSpy = vi.spyOn(browser.scripting, 'executeScript');

    const win1Status = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS', windowId: 1 },
      sidepanelSender(),
    );
    expect(win1Status).toMatchObject({ ok: true, status: { state: 'idle', tabId: 10 } });
    expect(querySpy).toHaveBeenCalledWith({ active: true, windowId: 1 });

    // Window 2 has no active tab; must fail safely without querying or falling back to Window 1
    const win2Missing = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION', windowId: 2 },
      sidepanelSender(),
    );
    expect(win2Missing).toMatchObject({
      ok: true,
      status: { state: 'error', reasonCode: 'NO_ACTIVE_TAB' },
    });
    expect(executeSpy).not.toHaveBeenCalled();

    // Explicit tabId from Window 1 must be rejected for Window 2 Side Panel
    const crossWindow = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION', windowId: 2, tabId: 10 },
      sidepanelSender(),
    );
    expect(getSpy).toHaveBeenCalledWith(10);
    expect(crossWindow).toMatchObject({
      ok: true,
      status: { state: 'error', tabId: 10, reasonCode: 'NO_ACTIVE_TAB' },
    });
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('allows connection check when tab.url is omitted, relies on Chrome executeScript enforcement, and supports passive liveness checks', async () => {
    stubTabs([{ id: 10, windowId: 1 }]);

    await recordAuthorizedTab({
      tabId: 10,
      windowId: 1,
      origin: 'https://portal.example',
      grantedAt: Date.now(),
    });

    const executeSpy = vi.spyOn(browser.scripting, 'executeScript');

    // Passive inspection must never inject automatically
    const passiveBefore = await computeTabStatus({ windowId: 1 });
    expect(passiveBefore).toMatchObject({
      state: 'idle',
      tabId: 10,
      message: 'Toolbar authorization recorded for this tab. Click Check Connection to verify access.',
    });
    expect(executeSpy).not.toHaveBeenCalled();

    executeSpy
      .mockResolvedValueOnce([
        {
          frameId: 0,
          documentId: 'doc-no-url-1',
          result: {
            url: 'https://portal.example/step-1',
            origin: 'https://portal.example',
            title: 'Portal Step 1',
            readyState: 'complete',
            visibilityState: 'visible',
          },
        },
      ] as never)
      .mockResolvedValueOnce([
        {
          frameId: 0,
          documentId: 'doc-no-url-1',
          result: 'https://portal.example/step-1',
        },
      ] as never);

    const checkRes = await handleRuntimeMessage(
      { type: 'PAFA_CHECK_TAB_CONNECTION', windowId: 1 },
      sidepanelSender(),
    );
    expect(checkRes).toMatchObject({
      ok: true,
      status: {
        state: 'connected',
        tabId: 10,
        report: {
          url: 'https://portal.example/step-1',
          origin: 'https://portal.example',
          documentId: 'doc-no-url-1',
        },
      },
    });

    await vi.waitFor(async () => {
      const connSignal = await fakeBrowser.storage.session.get(SESSION_CONNECTION_CHANGED_KEY);
      expect(connSignal[SESSION_CONNECTION_CHANGED_KEY]).toMatchObject({
        tabId: 10,
        windowId: 1,
      });
    });

    executeSpy.mockResolvedValueOnce([
      {
        frameId: 0,
        documentId: 'doc-no-url-1',
        result: 'https://portal.example/step-1',
      },
    ] as never);
    const passiveConnected = await computeTabStatus({ windowId: 1 });
    expect(passiveConnected.state).toBe('connected');

    // Revoked permission or cross-origin navigation without tab.url clears stale hint
    executeSpy.mockRejectedValueOnce(
      new Error(
        'Cannot access contents of the page. Extension manifest must request permission to access the respective host.',
      ),
    );
    const revokedStatus = await computeTabStatus({ windowId: 1 });
    expect(revokedStatus.state).toBe('needs_gesture');
    expect(await getAuthorizedTab(10)).toBeNull();
  });

  it('rejects cached hint without actual Chrome permission and classifies Chrome executeScript error types cleanly', async () => {
    stubTabs([{ id: 10, windowId: 1 }]);

    await recordAuthorizedTab({
      tabId: 10,
      windowId: 1,
      origin: 'https://stale.example',
      grantedAt: Date.now(),
    });

    const executeSpy = vi.spyOn(browser.scripting, 'executeScript');

    // 1. Permission denial clears stale hint
    executeSpy.mockRejectedValueOnce(
      new Error(
        'Cannot access contents of the page. Extension manifest must request permission to access the respective host.',
      ),
    );
    const denied = await runConnectionCheck({ windowId: 1 });
    expect(denied).toMatchObject({ state: 'needs_gesture', tabId: 10 });
    expect(await getAuthorizedTab(10)).toBeNull();

    // 2. Restricted browser URL clears hint and maps to RESTRICTED_URL
    await recordAuthorizedTab({
      tabId: 10,
      windowId: 1,
      origin: 'https://stale.example',
      grantedAt: Date.now(),
    });
    executeSpy.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'));
    const restricted = await runConnectionCheck({ windowId: 1 });
    expect(restricted).toMatchObject({
      state: 'restricted',
      tabId: 10,
      reasonCode: 'RESTRICTED_URL',
    });
    expect(await getAuthorizedTab(10)).toBeNull();

    // 3. Transient navigation interruption preserves authorization hint
    await recordAuthorizedTab({
      tabId: 10,
      windowId: 1,
      origin: 'https://stale.example',
      grantedAt: Date.now(),
    });
    executeSpy.mockRejectedValueOnce(new Error('Frame with ID 0 was removed.'));
    const navInterrupted = await runConnectionCheck({ windowId: 1 });
    expect(navInterrupted).toMatchObject({
      state: 'error',
      tabId: 10,
      reasonCode: 'NAVIGATION_INTERRUPTED',
    });
    expect(await getAuthorizedTab(10)).not.toBeNull();

    // 4. Unexpected injection failure maps to INJECTION_FAILED
    executeSpy.mockRejectedValueOnce(new Error('Unexpected scripting subsystem failure'));
    const failed = await runConnectionCheck({ windowId: 1 });
    expect(failed).toMatchObject({
      state: 'error',
      tabId: 10,
      reasonCode: 'INJECTION_FAILED',
    });
  });

  it('invalidates authorization when switching origin or losing worker isolation state', async () => {
    await recordAuthorizedTab({
      tabId: 10,
      windowId: 1,
      origin: 'https://first.example',
      grantedAt: Date.now(),
    });

    await handleTabUpdated(10, { url: 'https://first.example/page-2' });
    expect(await getAuthorizedTab(10)).not.toBeNull();

    await handleTabUpdated(10, { url: 'https://second.example/home' });
    expect(await getAuthorizedTab(10)).toBeNull();

    resetStorageIsolationState();
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockRejectedValue(new Error('storage blocked'));
    const blocked = await handleRuntimeMessage(
      { type: 'PAFA_GET_TAB_STATUS', windowId: 1 },
      sidepanelSender(),
    );
    expect(blocked).toMatchObject({
      ok: false,
      code: 'STORAGE_ISOLATION_FAILED',
    });
  });

  it('preserves Phase 1.2 latest-operation ownership when overlapping checks race', async () => {
    stubTabs([{ id: 11, windowId: 1, url: 'https://concurrent.example/a' }]);

    let releaseFirst!: (val: unknown) => void;
    const executeSpy = vi.spyOn(browser.scripting, 'executeScript');
    executeSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve;
        }) as never,
    );
    executeSpy
      .mockResolvedValueOnce([
        {
          frameId: 0,
          documentId: 'doc-new',
          result: {
            url: 'https://concurrent.example/a',
            origin: 'https://concurrent.example',
            title: 'Newest',
            readyState: 'complete',
            visibilityState: 'visible',
          },
        },
      ] as never)
      .mockResolvedValueOnce([
        {
          frameId: 0,
          documentId: 'doc-new',
          result: 'https://concurrent.example/a',
        },
      ] as never);

    const older = runConnectionCheck({ windowId: 1 }, { timeoutMs: 2000 });
    const newer = runConnectionCheck({ windowId: 1 }, { timeoutMs: 2000 });

    const newestRes = await newer;
    expect(newestRes).toMatchObject({
      state: 'connected',
      tabId: 11,
      report: { documentId: 'doc-new', title: 'Newest' },
    });

    releaseFirst([
      {
        frameId: 0,
        documentId: 'doc-old',
        result: {
          url: 'https://concurrent.example/a',
          origin: 'https://concurrent.example',
          title: 'Stale',
          readyState: 'complete',
          visibilityState: 'visible',
        },
      },
    ]);

    const olderRes = await older;
    expect(olderRes).toMatchObject({
      state: 'error',
      reasonCode: 'OPERATION_SUPERSEDED',
    });

    executeSpy.mockResolvedValueOnce([
      {
        frameId: 0,
        documentId: 'doc-new',
        result: 'https://concurrent.example/a',
      },
    ] as never);
    const finalStatus = await computeTabStatus({ windowId: 1 });
    expect(finalStatus).toMatchObject({
      state: 'connected',
      report: { documentId: 'doc-new', title: 'Newest' },
    });
  });
});
