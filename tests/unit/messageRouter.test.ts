import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleTabRemoved, handleTabUpdated } from '../../src/background/lifecycle';
import { computeTabStatus, runConnectionCheck } from '../../src/background/connections';
import { handleRuntimeMessage } from '../../src/background/messageRouter';
import {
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


  const url = 'https://forms.example.test/intake';
  const snapshot = { url, origin: new URL(url).origin, title: 'Fixture', readyState: 'complete', visibilityState: 'visible' };
  const reply = [{frameId: 0, documentId: 'doc', result: snapshot}];

  function fixture() {
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(async id => ({ id, url } as globalThis.Browser.tabs.Tab));
    return vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation(async details =>
      details.target.documentIds ? [{frameId: 0, documentId: 'doc', result: url}] : reply);
  }
  function barrier() {
    let open!: () => void;
    const wait = new Promise<void>(resolve => { open = resolve; });
    return {wait, open};
  }

  it('publishes the newest successful check even if the older final validation returns last', async () => {
    const script = fixture();
    const entered = barrier(), release = barrier();
    script.mockImplementationOnce(async () => reply).mockImplementationOnce(async () => {
      entered.open(); await release.wait;
      return [{frameId: 0, documentId: 'doc', result: url}];
    });
    const old = runConnectionCheck(201);
    await entered.wait;
    const [latest, other] = await Promise.all([runConnectionCheck(201),runConnectionCheck(202)]);
    expect(latest.state).toBe('connected');
    expect(other.state).toBe('connected');
    release.open();
    expect(await old).toMatchObject({reasonCode: 'OPERATION_SUPERSEDED'});
    expect(await computeTabStatus(201)).toEqual(latest);
    expect(await computeTabStatus(202)).toEqual(other);
  });

  it.each(['same-origin','cross-origin','close'])('invalidates during final document validation on %s', async kind => {
    const script = fixture();
    const entered = barrier(), release = barrier();
    script.mockImplementationOnce(async () => reply).mockImplementationOnce(async () => {
      entered.open(); await release.wait;
      return [{frameId: 0, documentId: 'doc', result: url}];
    });
    const check = runConnectionCheck(301);
    await entered.wait;
    if (kind === 'close') await handleTabRemoved(301);
    else await handleTabUpdated(301,{url: kind === 'same-origin' ? url + '/b' : 'https://other.invalid'});
    release.open();
    expect(await check).toMatchObject({reasonCode: 'NAVIGATION_INTERRUPTED'});
    expect((await computeTabStatus(301)).state).toBe('idle');
  });

  it.each(['injection','validation','preparation'])('deadline covers %s and discards late completion', async phase => {
    const script = fixture();
    const entered = barrier(), release = barrier();
    const delay = async () => { entered.open(); await release.wait; };
    if (phase === 'preparation') {
      (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = delay;
    } else {
      if (phase === 'validation') script.mockImplementationOnce(async () => reply);
      script.mockImplementationOnce(async () => { await delay(); return reply; });
    }
    vi.useFakeTimers();
    try {
      const pending = runConnectionCheck(401,{timeoutMs: 100});
      await entered.wait;
      await vi.advanceTimersByTimeAsync(101);
      expect(await pending).toMatchObject({reasonCode: 'CONTENT_SCRIPT_TIMEOUT'});
      release.open();
      await vi.advanceTimersByTimeAsync(1);
      expect((await computeTabStatus(401)).state).not.toBe('connected');
    } finally { release.open(); vi.useRealTimers(); }
  });

  it.each([[], [{...reply[0], documentId: ''}], [{...reply[0], frameId: 1}]])(
    'rejects invalid browser injection identity %#', async (...entries) => {
      fixture().mockImplementationOnce(async () => entries);
      expect(await runConnectionCheck(105)).toMatchObject({reasonCode:'INJECTION_FAILED'});
    },
  );

  it('rejects former ACKs, replay and duplicate messages regardless of tab, frame or document', async () => {
    const payload = {type:'PAFA_CONTENT_ACK',operationId:crypto.randomUUID(), nonce:crypto.randomUUID(),
      origin:snapshot.origin,title:'Fixture',readyState:'complete',visibilityState:'visible'};
    for (const sender of [
      {tab:{id:1},frameId:0,documentId:'doc'}, {tab:{id:1},frameId:0,documentId:'doc'},
      {tab:{id:2},frameId:0,documentId:'doc'}, {tab:{id:1},frameId:1,documentId:'doc'},
      {tab:{id:1},frameId:0,documentId:'other'},
    ]) {
      expect((await handleRuntimeMessage(payload,{...sender,id:EXT_ID,origin:snapshot.origin,url})).ok).toBe(false);
    }
  });
});
