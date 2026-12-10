import { browser } from 'wxt/browser';
import {
  ConnectionStatusSchema,
  LaunchDiagnosticSchema,
  ThemeModeSchema,
  type ConnectionStatus,
  type LaunchDiagnostic,
  type StorageIsolationStatus,
  type ThemeMode,
} from './messages';

const THEME_STORAGE_KEY = 'pafa_ui_theme_mode';
const SESSION_AUTHORIZED_TABS_KEY = 'pafa_session_authorized_tabs';
const SESSION_PENDING_OPS_KEY = 'pafa_session_pending_operations';
const SESSION_TAB_STATUSES_KEY = 'pafa_session_tab_statuses';
const SESSION_LAUNCH_DIAGNOSTIC_KEY = 'pafa_session_launch_diagnostic';

const MAX_PENDING_OPERATIONS = 24;
const SETTLED_OPERATION_RETENTION_MS = 60_000;

export interface AuthorizedTabRecord {
  tabId: number;
  origin: string;
  grantedAt: number;
}

export type PendingOperationStatus =
  | 'injecting'
  | 'awaiting_ack'
  | 'acknowledged'
  | 'consumed'
  | 'cancelled'
  | 'failed';

export interface PendingOperationRecord {
  operationId: string;
  operationType: 'CONNECTIVITY_CHECK';
  tabId: number;
  frameId: number;
  nonce: string;
  expectedOrigin: string;
  expectedDocumentId?: string;
  createdAt: number;
  expiresAt: number;
  status: PendingOperationStatus;
  ackData?: {
    documentId: string;
    origin: string;
    title: string;
    readyState: 'loading' | 'interactive' | 'complete';
    visibilityState: string;
    acknowledgedAt: number;
  };
  failureReason?: string;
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
    await browser.storage.session.set({ [SESSION_AUTHORIZED_TABS_KEY]: existing });
  });
}

export async function getAuthorizedTab(tabId: number): Promise<AuthorizedTabRecord | null> {
  await assertProtectedStorageReady();
  const existing = await getAuthorizedTabsMapRaw();
  return existing[String(tabId)] ?? null;
}

export async function clearAuthorizedTab(tabId: number): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    const existing = await getAuthorizedTabsMapRaw();
    if (String(tabId) in existing) {
      delete existing[String(tabId)];
      await browser.storage.session.set({ [SESSION_AUTHORIZED_TABS_KEY]: existing });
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

function prunePendingOperationsMap(
  ops: Record<string, PendingOperationRecord>,
  now = Date.now(),
): Record<string, PendingOperationRecord> {
  const activeEntries = Object.entries(ops).filter(([, record]) => {
    const isActive =
      record.status === 'injecting' ||
      record.status === 'awaiting_ack' ||
      record.status === 'acknowledged';
    if (isActive) {
      return record.expiresAt + SETTLED_OPERATION_RETENTION_MS > now;
    }
    return record.createdAt + SETTLED_OPERATION_RETENTION_MS > now;
  });

  if (activeEntries.length <= MAX_PENDING_OPERATIONS) {
    return Object.fromEntries(activeEntries);
  }

  activeEntries.sort(([, a], [, b]) => b.createdAt - a.createdAt);
  return Object.fromEntries(activeEntries.slice(0, MAX_PENDING_OPERATIONS));
}

async function getPendingOperationsMapRaw(): Promise<Record<string, PendingOperationRecord>> {
  const data = await browser.storage.session.get(SESSION_PENDING_OPS_KEY);
  const raw = data[SESSION_PENDING_OPS_KEY];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, PendingOperationRecord>) };
  }
  return {};
}

export async function createPendingOperation(record: PendingOperationRecord): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    const ops = prunePendingOperationsMap(await getPendingOperationsMapRaw());
    // Cancel any previous in-flight operation for the same tab so stale ops cannot overwrite newer state
    for (const [opId, existing] of Object.entries(ops)) {
      if (
        existing.tabId === record.tabId &&
        (existing.status === 'injecting' ||
          existing.status === 'awaiting_ack' ||
          existing.status === 'acknowledged')
      ) {
        ops[opId] = {
          ...existing,
          status: 'cancelled',
          failureReason: 'Superseded by a newer connectivity check.',
        };
      }
    }
    ops[record.operationId] = record;
    await browser.storage.session.set({
      [SESSION_PENDING_OPS_KEY]: prunePendingOperationsMap(ops),
    });
  });
}

export async function getPendingOperation(
  operationId: string,
): Promise<PendingOperationRecord | null> {
  await assertProtectedStorageReady();
  const ops = await getPendingOperationsMapRaw();
  return ops[operationId] ?? null;
}

export async function mutatePendingOperation<T>(
  operationId: string,
  mutator: (current: PendingOperationRecord | null) => {
    next?: PendingOperationRecord | null;
    result: T;
  },
): Promise<T> {
  await assertProtectedStorageReady();
  return await withSessionMutex(async () => {
    const ops = prunePendingOperationsMap(await getPendingOperationsMapRaw());
    const current = ops[operationId] ?? null;
    const { next, result } = mutator(current);
    if (next === null) {
      delete ops[operationId];
      await browser.storage.session.set({ [SESSION_PENDING_OPS_KEY]: ops });
    } else if (next !== undefined) {
      ops[operationId] = next;
      await browser.storage.session.set({
        [SESSION_PENDING_OPS_KEY]: prunePendingOperationsMap(ops),
      });
    }
    return result;
  });
}

export async function cancelPendingOperationsForTab(
  tabId: number,
  reason = 'Tab navigated or closed.',
): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    const ops = prunePendingOperationsMap(await getPendingOperationsMapRaw());
    let changed = false;
    for (const [opId, op] of Object.entries(ops)) {
      if (
        op.tabId === tabId &&
        (op.status === 'injecting' ||
          op.status === 'awaiting_ack' ||
          op.status === 'acknowledged')
      ) {
        ops[opId] = {
          ...op,
          status: 'cancelled',
          failureReason: reason,
        };
        changed = true;
      }
    }
    if (changed) {
      await browser.storage.session.set({ [SESSION_PENDING_OPS_KEY]: ops });
    }
  });
}

async function getTabStatusesMapRaw(): Promise<Record<string, ConnectionStatus>> {
  const data = await browser.storage.session.get(SESSION_TAB_STATUSES_KEY);
  const raw = data[SESSION_TAB_STATUSES_KEY];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, ConnectionStatus>) };
  }
  return {};
}

export async function saveTabConnectionStatus(
  tabId: number,
  status: ConnectionStatus,
): Promise<void> {
  await assertProtectedStorageReady();
  const validated = ConnectionStatusSchema.parse(status);
  await withSessionMutex(async () => {
    const existing = await getTabStatusesMapRaw();
    existing[String(tabId)] = validated;
    await browser.storage.session.set({ [SESSION_TAB_STATUSES_KEY]: existing });
  });
}

export async function getTabConnectionStatus(tabId: number): Promise<ConnectionStatus | null> {
  await assertProtectedStorageReady();
  const existing = await getTabStatusesMapRaw();
  const raw = existing[String(tabId)];
  if (!raw) return null;
  const parsed = ConnectionStatusSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function clearTabConnectionStatus(tabId: number): Promise<void> {
  await assertProtectedStorageReady();
  await withSessionMutex(async () => {
    const existing = await getTabStatusesMapRaw();
    if (String(tabId) in existing) {
      delete existing[String(tabId)];
      await browser.storage.session.set({ [SESSION_TAB_STATUSES_KEY]: existing });
    }
  });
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
