import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  handleActionClicked,
  handleTabRemoved,
  handleTabUpdated,
} from '../../src/background/lifecycle';
import {
  createPendingOperation,
  getAuthorizedTab,
  getLaunchDiagnostic,
  getPendingOperation,
  getTabConnectionStatus,
  recordAuthorizedTab,
  resetStorageIsolationState,
  saveTabConnectionStatus,
} from '../../src/shared/storage';

type StorageWithAccessLevel = {
  setAccessLevel?: (options: { accessLevel: string }) => Promise<void>;
};

describe('background lifecycle & launch diagnostics (CX-P1-04, CX-P1-06)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    resetStorageIsolationState();
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockResolvedValue(undefined);
    (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockResolvedValue(undefined);
  });

  it('opens sidePanel cleanly on toolbar click and records temporary activeTab authorization', async () => {
    const openSpy = vi.spyOn(fakeBrowser.sidePanel, 'open').mockResolvedValue(undefined);
    const sendSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const outcome = await handleActionClicked({
      id: 15,
      windowId: 3,
      url: 'https://forms.example.test/apply',
    });

    expect(outcome).toEqual({ opened: true });
    expect(openSpy).toHaveBeenCalledWith({ windowId: 3 });
    expect(await getAuthorizedTab(15)).toMatchObject({
      tabId: 15,
      origin: 'https://forms.example.test',
    });
    expect(await getLaunchDiagnostic()).toBeNull();
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'PAFA_TAB_CONTEXT_CHANGED',
      tabId: 15,
      reason: 'tab_activated',
    });
  });

  it('captures sanitized launch diagnostics instead of swallowing sidePanel.open failures (CX-P1-06)', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(fakeBrowser.sidePanel, 'open').mockRejectedValue(
      new Error('No active user gesture for window'),
    );
    const sendSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const outcome = await handleActionClicked({
      id: 18,
      windowId: 9,
      url: 'https://forms.example.test/apply',
    });

    expect(outcome.opened).toBe(false);
    expect(outcome.diagnostic?.code).toBe('SIDEPANEL_OPEN_FAILED');
    expect(outcome.diagnostic?.message).toContain('No active user gesture for window');
    expect(outcome.diagnostic?.recoveryHint).toContain('toolbar icon');

    const stored = await getLaunchDiagnostic();
    expect(stored).toEqual(outcome.diagnostic);
    expect(consoleSpy).toHaveBeenCalled();
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'PAFA_TAB_CONTEXT_CHANGED',
      tabId: 18,
      reason: 'launch_diagnostic',
    });
  });

  it('handles missing windowId/tabId launch failures without throwing unhandled rejections', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const outcome = await handleActionClicked({});
    expect(outcome.opened).toBe(false);
    expect(outcome.diagnostic?.code).toBe('SIDEPANEL_OPEN_FAILED');
  });

  it('invalidates document connection status and pending operations on same-origin and cross-origin navigation', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const opId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await recordAuthorizedTab({
      tabId: 21,
      origin: 'https://example.com',
      grantedAt: Date.now(),
    });
    await saveTabConnectionStatus(21, {
      state: 'connected',
      tabId: 21,
      report: {
        operationId: opId,
        documentId: 'DOC-A',
        url: 'https://example.com/form-a',
        origin: 'https://example.com',
        title: 'Form A',
        readyState: 'complete',
        visibilityState: 'visible',
        checkedAt: new Date().toISOString(),
        roundTripVerified: true,
      },
    });
    await createPendingOperation({
      operationId: opId,
      operationType: 'CONNECTIVITY_CHECK',
      tabId: 21,
      frameId: 0,
      nonce: '11111111-1111-4111-8111-111111111111',
      expectedOrigin: 'https://example.com',
      expectedDocumentId: 'DOC-A',
      createdAt: Date.now(),
      expiresAt: Date.now() + 5000,
      status: 'awaiting_ack',
    });

    // Same-origin navigation: must invalidate stale document status & op, while preserving same-origin activeTab record
    await handleTabUpdated(21, { status: 'loading', url: 'https://example.com/form-b' });
    expect(await getTabConnectionStatus(21)).toBeNull();
    expect((await getPendingOperation(opId))?.status).toBe('cancelled');
    expect((await getAuthorizedTab(21))?.origin).toBe('https://example.com');

    // Cross-origin navigation: must ALSO clear authorizedTab
    await handleTabUpdated(21, { status: 'loading', url: 'https://other.example/page' });
    expect(await getAuthorizedTab(21)).toBeNull();
  });

  it('cleans up tab state when a tab is closed', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);
    const opId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    await recordAuthorizedTab({
      tabId: 33,
      origin: 'https://example.com',
      grantedAt: Date.now(),
    });
    await createPendingOperation({
      operationId: opId,
      operationType: 'CONNECTIVITY_CHECK',
      tabId: 33,
      frameId: 0,
      nonce: '22222222-2222-4222-8222-222222222222',
      expectedOrigin: 'https://example.com',
      createdAt: Date.now(),
      expiresAt: Date.now() + 5000,
      status: 'injecting',
    });

    await handleTabRemoved(33);
    expect(await getAuthorizedTab(33)).toBeNull();
    expect(await getTabConnectionStatus(33)).toBeNull();
    expect((await getPendingOperation(opId))?.status).toBe('cancelled');
  });
});
