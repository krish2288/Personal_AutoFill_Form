import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  assertProtectedStorageReady,
  ensureTrustedStorageAccessLevels,
  getThemePreference,
  isTrustedStorageAccessApplied,
  ProtectedStorageUnavailableError,
  resetStorageIsolationState,
  setThemePreference,
} from '../../src/shared/storage';

type StorageWithAccessLevel = {
  setAccessLevel?: (options: { accessLevel: string }) => Promise<void>;
};

describe('fail-closed TRUSTED_CONTEXTS storage isolation (CX-P1-01)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    resetStorageIsolationState();
    delete (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel;
    delete (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel;
  });

  it('marks isolation active only when both local and session setAccessLevel succeed', async () => {
    const localSpy = vi.fn().mockResolvedValue(undefined);
    const sessionSpy = vi.fn().mockResolvedValue(undefined);
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = localSpy;
    (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = sessionSpy;

    const status = await ensureTrustedStorageAccessLevels();
    expect(status.state).toBe('enforced');
    expect(status.localEnforced).toBe(true);
    expect(status.sessionEnforced).toBe(true);
    expect(isTrustedStorageAccessApplied()).toBe(true);
    expect(localSpy).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
    expect(sessionSpy).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });

    await setThemePreference('dark');
    expect(await getThemePreference()).toBe('dark');
  });

  it('fails closed when local or session setAccessLevel API is missing', async () => {
    const statusBothMissing = await ensureTrustedStorageAccessLevels();
    expect(statusBothMissing.state).toBe('unavailable');
    expect(isTrustedStorageAccessApplied()).toBe(false);
    await expect(assertProtectedStorageReady()).rejects.toBeInstanceOf(
      ProtectedStorageUnavailableError,
    );
    await expect(getThemePreference()).rejects.toBeInstanceOf(ProtectedStorageUnavailableError);

    // Partial API presence (local exists, session missing) must still fail closed
    resetStorageIsolationState();
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockResolvedValue(undefined);
    const statusSessionMissing = await ensureTrustedStorageAccessLevels();
    expect(statusSessionMissing.state).toBe('unavailable');
    expect(isTrustedStorageAccessApplied()).toBe(false);
    await expect(setThemePreference('light')).rejects.toBeInstanceOf(
      ProtectedStorageUnavailableError,
    );
  });

  it('fails closed on local, session, or partial rejection without sticking to enforced', async () => {
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockRejectedValue(new Error('local denied'));
    (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockResolvedValue(undefined);

    const localFailed = await ensureTrustedStorageAccessLevels();
    expect(localFailed.state).toBe('failed');
    expect(localFailed.localEnforced).toBe(false);
    expect(localFailed.sessionEnforced).toBe(true);
    expect(isTrustedStorageAccessApplied()).toBe(false);

    // Reverse partial failure: local succeeds, session rejects
    resetStorageIsolationState();
    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockResolvedValue(undefined);
    (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = vi
      .fn()
      .mockRejectedValue(new Error('session denied'));

    const sessionFailed = await ensureTrustedStorageAccessLevels();
    expect(sessionFailed.state).toBe('failed');
    expect(sessionFailed.localEnforced).toBe(true);
    expect(sessionFailed.sessionEnforced).toBe(false);
    expect(isTrustedStorageAccessApplied()).toBe(false);
    await expect(assertProtectedStorageReady()).rejects.toBeInstanceOf(
      ProtectedStorageUnavailableError,
    );
  });

  it('deduplicates concurrent initialization calls and re-enforces after worker restart', async () => {
    let resolveLocal!: () => void;
    const localPromise = new Promise<void>((res) => {
      resolveLocal = res;
    });
    const localSpy = vi.fn().mockReturnValue(localPromise);
    const sessionSpy = vi.fn().mockResolvedValue(undefined);

    (fakeBrowser.storage.local as unknown as StorageWithAccessLevel).setAccessLevel = localSpy;
    (fakeBrowser.storage.session as unknown as StorageWithAccessLevel).setAccessLevel = sessionSpy;

    const callA = ensureTrustedStorageAccessLevels();
    const callB = ensureTrustedStorageAccessLevels();
    expect(localSpy).toHaveBeenCalledTimes(1);
    expect(sessionSpy).toHaveBeenCalledTimes(1);

    resolveLocal();
    const [resA, resB] = await Promise.all([callA, callB]);
    expect(resA.state).toBe('enforced');
    expect(resB.state).toBe('enforced');

    // Simulate MV3 service worker restart resetting module state
    resetStorageIsolationState();
    expect(isTrustedStorageAccessApplied()).toBe(false);

    const restarted = await ensureTrustedStorageAccessLevels();
    expect(restarted.state).toBe('enforced');
    expect(localSpy).toHaveBeenCalledTimes(2);
    expect(sessionSpy).toHaveBeenCalledTimes(2);
  });
});
