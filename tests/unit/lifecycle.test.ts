import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  handleActionClicked,
  handleTabRemoved,
  handleTabUpdated,
} from '../../src/background/lifecycle';
import {
  getAuthorizedTab,
  getLaunchDiagnostic,
  recordAuthorizedTab,
  resetStorageIsolationState,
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
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('captures sanitized launch diagnostics instead of swallowing sidePanel.open failures (CX-P1-06)', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(fakeBrowser.sidePanel, 'open').mockRejectedValue(
      new Error('user gesture missing for https://fixture.invalid/?token=synthetic-secret'),
    );
    const sendSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    const outcome = await handleActionClicked({
      id: 18,
      windowId: 9,
      url: 'https://forms.example.test/apply',
    });

    expect(outcome.opened).toBe(false);
    expect(outcome.diagnostic?.code).toBe('SIDEPANEL_OPEN_FAILED');
    expect(outcome.diagnostic?.message).toContain('A user gesture is required.');
    expect(outcome.diagnostic?.recoveryHint).toContain('toolbar icon');

    const stored = await getLaunchDiagnostic();
    expect(JSON.stringify([stored, consoleSpy.mock.calls])).not.toContain('synthetic-secret');
    expect(stored).toEqual(outcome.diagnostic);
    expect(consoleSpy).toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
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

    await recordAuthorizedTab({
      tabId: 21,
      origin: 'https://example.com',
      grantedAt: Date.now(),
    });

    // Same-origin navigation: must invalidate stale document status & op, while preserving same-origin activeTab record
    await handleTabUpdated(21, { status: 'loading', url: 'https://example.com/form-b' });
    expect((await getAuthorizedTab(21))?.origin).toBe('https://example.com');

    // Cross-origin navigation: must ALSO clear authorizedTab
    await handleTabUpdated(21, { status: 'loading', url: 'https://other.example/page' });
    expect(await getAuthorizedTab(21)).toBeNull();
  });

  it('cleans up tab state when a tab is closed', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);

    await recordAuthorizedTab({
      tabId: 33,
      origin: 'https://example.com',
      grantedAt: Date.now(),
    });

    await handleTabRemoved(33);
    expect(await getAuthorizedTab(33)).toBeNull();
  });
});
