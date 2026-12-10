import { browser } from 'wxt/browser';
import {
  LaunchDiagnosticSchema,
  ThemeModeSchema,
  type LaunchDiagnostic,
  type StorageIsolationStatus,
  type ThemeMode,
} from './messages';

const THEME_STORAGE_KEY = 'pafa_ui_theme_mode';
const SESSION_AUTHORIZED_TABS_KEY = 'pafa_session_authorized_tabs';
export const SESSION_AUTH_CHANGED_KEY = 'pafa_authorization_changed';
export const SESSION_CONNECTION_CHANGED_KEY = 'pafa_connection_changed';
export const SESSION_LAUNCH_DIAGNOSTIC_KEY = 'pafa_session_launch_diagnostic';


export interface AuthorizedTabRecord {
  tabId: number;
  origin: string;
  windowId?: number;
  grantedAt: number;
}

export interface SessionChangeSignal {
  tabId?: number;
  windowId?: number;
  eventId: string;
}

export class ProtectedStorageUnavailableError extends Error {
  readonly isolationStatus: StorageIsolationStatus;

  constructor(status: StorageIsolationStatus) {
    super(
      status.reason ??
        'Protected extension storage is unavailable because TRUSTED_CONTEXTS isolation could not be enforced.',
    );
    this.name = 'ProtectedStorageUnavailableError';
    this.isolationStatus = status;
  }
}

let currentIsolationStatus: StorageIsolationStatus = {
  state: 'uninitialized',
  localEnforced: false,
  sessionEnforced: false,
};
let inFlightIsolationPromise: Promise<StorageIsolationStatus> | null = null;
let sessionMutationQueue: Promise<unknown> = Promise.resolve();

function withSessionMutex<T>(operation: () => Promise<T>): Promise<T> {
  const next = sessionMutationQueue.then(operation, operation);
  sessionMutationQueue = next.catch(() => undefined);
  return next;
}

/**
 * Resets cached isolation state (used to simulate MV3 service worker restarts in tests).
 */
export function resetStorageIsolationState(): void {
  currentIsolationStatus = {
    state: 'uninitialized',
    localEnforced: false,
    sessionEnforced: false,
  };
  inFlightIsolationPromise = null;
}

export function getStorageIsolationStatus(): StorageIsolationStatus {
  return { ...currentIsolationStatus };
}

export function isTrustedStorageAccessApplied(): boolean {
  return (
    currentIsolationStatus.state === 'enforced' &&
    currentIsolationStatus.localEnforced &&
    currentIsolationStatus.sessionEnforced
  );
}

/**
 * Fail-closed TRUSTED_CONTEXTS enforcement for both local and session storage areas.
 * Deduplicates concurrent calls via a single in-flight promise and never treats
 * missing APIs or partial failures as active protection.
 */
export async function ensureTrustedStorageAccessLevels(options?: {
  force?: boolean;
}): Promise<StorageIsolationStatus> {
  if (!options?.force && isTrustedStorageAccessApplied()) {
    return getStorageIsolationStatus();
  }

  if (inFlightIsolationPromise) {
    return inFlightIsolationPromise;
  }

  inFlightIsolationPromise = (async (): Promise<StorageIsolationStatus> => {
    currentIsolationStatus = {
      state: 'uninitialized',
      localEnforced: false,
      sessionEnforced: false,
    };

    const localArea = browser.storage?.local;
    const sessionArea = browser.storage?.session;
    const hasLocalApi = typeof localArea?.setAccessLevel === 'function';
    const hasSessionApi = typeof sessionArea?.setAccessLevel === 'function';

    if (!hasLocalApi || !hasSessionApi) {
      const missing: string[] = [];
      if (!hasLocalApi) missing.push('storage.local.setAccessLevel');
      if (!hasSessionApi) missing.push('storage.session.setAccessLevel');
      currentIsolationStatus = {
        state: 'unavailable',
        localEnforced: false,
        sessionEnforced: false,
        reason: `Required storage isolation API unavailable: ${missing.join(', ')}.`,
        checkedAt: Date.now(),
      };
      return getStorageIsolationStatus();
    }

    const [localResult, sessionResult] = await Promise.allSettled([
      localArea.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
      sessionArea.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    ]);

    const localEnforced = localResult.status === 'fulfilled';
    const sessionEnforced = sessionResult.status === 'fulfilled';

    if (localEnforced && sessionEnforced) {
      currentIsolationStatus = {
        state: 'enforced',
        localEnforced: true,
        sessionEnforced: true,
        checkedAt: Date.now(),
      };
      return getStorageIsolationStatus();
    }

    const failedAreas: string[] = [];
    if (!localEnforced) failedAreas.push('storage.local');
    if (!sessionEnforced) failedAreas.push('storage.session');

    currentIsolationStatus = {
      state: 'failed',
      localEnforced,
      sessionEnforced,
      reason: `Failed to enforce TRUSTED_CONTEXTS isolation on: ${failedAreas.join(', ')}.`,
      checkedAt: Date.now(),
    };
    return getStorageIsolationStatus();
  })().finally(() => {
    inFlightIsolationPromise = null;
  });

  return inFlightIsolationPromise;
}

/**
 * Mandatory readiness gate for any protected storage operation (including future Phase 2 vault access).
 */
export async function assertProtectedStorageReady(): Promise<StorageIsolationStatus> {
  const status = await ensureTrustedStorageAccessLevels();
  if (status.state !== 'enforced' || !status.localEnforced || !status.sessionEnforced) {
    throw new ProtectedStorageUnavailableError(status);
  }
  return status;
}

export async function getThemePreference(): Promise<ThemeMode> {
  await assertProtectedStorageReady();
  const result = await browser.storage.local.get(THEME_STORAGE_KEY);
  const parsed = ThemeModeSchema.safeParse(result[THEME_STORAGE_KEY]);
  return parsed.success ? parsed.data : 'system';
}

export async function setThemePreference(mode: ThemeMode): Promise<void> {
  await assertProtectedStorageReady();
  const valid = ThemeModeSchema.parse(mode);
  await browser.storage.local.set({ [THEME_STORAGE_KEY]: valid });
}

export async function recordAuthorizedTab(record: AuthorizedTabRecord): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    const existing = await getAuthorizedTabsMapRaw();
    existing[String(record.tabId)] = record;
    await browser.storage.session.set({
      [SESSION_AUTHORIZED_TABS_KEY]: existing,
      [SESSION_AUTH_CHANGED_KEY]: {
        tabId: record.tabId,
        windowId: record.windowId,
        eventId: crypto.randomUUID(),
      } satisfies SessionChangeSignal,
    });
  });
}

export async function publishAuthorizationChangedSignal(
  target?: Pick<SessionChangeSignal, 'tabId' | 'windowId'>,
): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    await browser.storage.session.set({
      [SESSION_AUTH_CHANGED_KEY]: {
        tabId: target?.tabId,
        windowId: target?.windowId,
        eventId: crypto.randomUUID(),
      } satisfies SessionChangeSignal,
    });
  });
}

export async function publishConnectionChangedSignal(
  target?: Pick<SessionChangeSignal, 'tabId' | 'windowId'>,
): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    await browser.storage.session.set({
      [SESSION_CONNECTION_CHANGED_KEY]: {
        tabId: target?.tabId,
        windowId: target?.windowId,
        eventId: crypto.randomUUID(),
      } satisfies SessionChangeSignal,
    });
  });
}

export async function getAuthorizedTab(tabId: number): Promise<AuthorizedTabRecord | null> {
  await assertProtectedStorageReady();
  const existing = await getAuthorizedTabsMapRaw();
  return existing[String(tabId)] ?? null;
}

export async function clearAuthorizedTab(
  tabId: number,
  options?: { notify?: boolean; windowId?: number },
): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    const existing = await getAuthorizedTabsMapRaw();
    if (String(tabId) in existing) {
      delete existing[String(tabId)];
      const payload: Record<string, unknown> = {
        [SESSION_AUTHORIZED_TABS_KEY]: existing,
      };
      if (options?.notify) {
        payload[SESSION_AUTH_CHANGED_KEY] = {
          tabId,
          windowId: options.windowId,
          eventId: crypto.randomUUID(),
        } satisfies SessionChangeSignal;
      }
      await browser.storage.session.set(payload);
    } else if (options?.notify) {
      await browser.storage.session.set({
        [SESSION_AUTH_CHANGED_KEY]: {
          tabId,
          windowId: options.windowId,
          eventId: crypto.randomUUID(),
        } satisfies SessionChangeSignal,
      });
    }
  });
}

async function getAuthorizedTabsMapRaw(): Promise<Record<string, AuthorizedTabRecord>> {
  const data = await browser.storage.session.get(SESSION_AUTHORIZED_TABS_KEY);
  const raw = data[SESSION_AUTHORIZED_TABS_KEY];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, AuthorizedTabRecord>) };
  }
  return {};
}

export async function saveLaunchDiagnostic(diagnostic: LaunchDiagnostic): Promise<void> {
  await assertProtectedStorageReady();
  const validated = LaunchDiagnosticSchema.parse(diagnostic);
  await withSessionMutex(async () => {
    await browser.storage.session.set({ [SESSION_LAUNCH_DIAGNOSTIC_KEY]: validated });
  });
}

export async function getLaunchDiagnostic(): Promise<LaunchDiagnostic | null> {
  await assertProtectedStorageReady();
  const data = await browser.storage.session.get(SESSION_LAUNCH_DIAGNOSTIC_KEY);
  const parsed = LaunchDiagnosticSchema.safeParse(data[SESSION_LAUNCH_DIAGNOSTIC_KEY]);
  return parsed.success ? parsed.data : null;
}

export async function clearLaunchDiagnostic(): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    await browser.storage.session.remove(SESSION_LAUNCH_DIAGNOSTIC_KEY);
  });
}
