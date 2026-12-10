import { browser } from 'wxt/browser';
import { toErrorMessage } from '../shared/errors';
import {
  ThemeModeSchema,
  type ConnectionStatus,
  type LaunchDiagnostic,
  type PrivacySnapshot,
  type ServiceWorkerResponse,
  type StorageIsolationStatus,
} from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import {
  classifyMessageSender,
  isMessageTypeAuthorizedForRole,
  parseContentScriptMessage,
  parseTrustedUiRequest,
  sanitizeDocumentText,
  type SenderContext,
} from '../shared/security';
import {
  clearLaunchDiagnostic,
  clearTabConnectionStatus,
  createPendingOperation,
  ensureTrustedStorageAccessLevels,
  getAuthorizedTab,
  getLaunchDiagnostic,
  getPendingOperation,
  getTabConnectionStatus,
  getThemePreference,
  isTrustedStorageAccessApplied,
  mutatePendingOperation,
  ProtectedStorageUnavailableError,
  type PendingOperationRecord,
  saveTabConnectionStatus,
  setThemePreference,
} from '../shared/storage';

const DEFAULT_CONNECTIVITY_TIMEOUT_MS = 5_000;

async function getActiveTab(targetTabId?: number): Promise<globalThis.Browser.tabs.Tab | null> {
  if (typeof targetTabId === 'number') {
    try {
      return await browser.tabs.get(targetTabId);
    } catch {
      return null;
    }
  }
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

function storageIsolationFailureResponse(isolation: StorageIsolationStatus): ServiceWorkerResponse {
  return {
    ok: false,
    code: 'STORAGE_ISOLATION_FAILED',
    message:
      isolation.reason ??
      'Protected extension storage isolation (TRUSTED_CONTEXTS) could not be enforced.',
    recoveryHint:
      'Reload the extension or update to Chrome/Edge 120+ so storage access-level protections can initialize.',
  };
}

async function probeDocumentLiveness(
  tabId: number,
  documentId: string,
  expectedOrigin: string,
  expectedUrl: string,
): Promise<boolean> {
  try {
    const response = await browser.tabs.sendMessage(
      tabId,
      {
        type: 'PAFA_PROBE_LIVENESS',
        expectedDocumentId: documentId,
      },
      { frameId: 0, documentId },
    );
    if (!response || typeof response !== 'object') {
      return false;
    }
    const probe = response as { alive?: unknown; origin?: unknown; url?: unknown };
    return (
      probe.alive === true && probe.origin === expectedOrigin && probe.url === expectedUrl
    );
  } catch {
    return false;
  }
}

export async function computeTabStatus(targetTabId?: number): Promise<ConnectionStatus> {
  const tab = await getActiveTab(targetTabId);
  if (!tab || typeof tab.id !== 'number') {
    return {
      state: 'error',
      reasonCode: 'NO_ACTIVE_TAB',
      message: 'No active browser tab was found in the current window.',
    };
  }

  const stored = await getTabConnectionStatus(tab.id);
  if (stored && stored.state === 'connected' && stored.tabId === tab.id) {
    if (!tab.url) {
      await clearTabConnectionStatus(tab.id);
      return {
        state: 'needs_gesture',
        tabId: tab.id,
        message:
          'Active tab access was reset or is not yet granted. Click the PAFA toolbar icon on this tab, then run Check Connection.',
      };
    }

    const scriptability = evaluateUrlScriptability(tab.url);
    if (!scriptability.scriptable) {
      await clearTabConnectionStatus(tab.id);
      return {
        state: 'restricted',
        tabId: tab.id,
        reasonCode: 'RESTRICTED_URL',
        message: scriptability.reason ?? 'This page cannot be accessed by extensions.',
      };
    }

    const sameUrlAndOrigin =
      scriptability.origin === stored.report.origin && tab.url === stored.report.url;
    if (sameUrlAndOrigin) {
      const alive = await probeDocumentLiveness(
        tab.id,
        stored.report.documentId,
        stored.report.origin,
        stored.report.url,
      );
      if (alive) {
        return stored;
      }
    }

    // Same-origin reload, SPA route change, or unloaded document: invalidate stale connected state
    await clearTabConnectionStatus(tab.id);
  }

  if (!tab.url) {
    const auth = await getAuthorizedTab(tab.id);
    if (!auth) {
      return {
        state: 'needs_gesture',
        tabId: tab.id,
        message:
          'Click the PAFA toolbar icon while viewing this tab to grant temporary activeTab access, then click Check Connection.',
      };
    }
    return {
      state: 'needs_gesture',
      tabId: tab.id,
      message:
        'Temporary activeTab access may have expired after navigation. Click the PAFA toolbar icon again to re-authorize this tab.',
    };
  }

  const scriptability = evaluateUrlScriptability(tab.url);
  if (!scriptability.scriptable) {
    return {
      state: 'restricted',
      tabId: tab.id,
      reasonCode: 'RESTRICTED_URL',
      message: scriptability.reason ?? 'This page is restricted by browser policy.',
    };
  }

  if (stored && stored.state === 'error' && stored.tabId === tab.id) {
    return stored;
  }

  return {
    state: 'idle',
    tabId: tab.id,
    message: `Tab authorized for ${scriptability.origin}. Click Check Connection to verify content-script connectivity.`,
  };
}

export async function runConnectionCheck(
  targetTabId?: number,
  options?: { timeoutMs?: number },
): Promise<ConnectionStatus> {
  const timeoutMs = Math.max(10, options?.timeoutMs ?? DEFAULT_CONNECTIVITY_TIMEOUT_MS);
  const tab = await getActiveTab(targetTabId);
  if (!tab || typeof tab.id !== 'number') {
    return {
      state: 'error',
      reasonCode: 'NO_ACTIVE_TAB',
      message: 'No active tab found to check.',
    };
  }

  if (!tab.url) {
    const status: ConnectionStatus = {
      state: 'needs_gesture',
      tabId: tab.id,
      message:
        'activeTab access is not active on this tab. Click the PAFA toolbar icon on the tab first, or verify a supported webpage is focused.',
    };
    await saveTabConnectionStatus(tab.id, status);
    return status;
  }

  const scriptability = evaluateUrlScriptability(tab.url);
  if (!scriptability.scriptable || !scriptability.origin) {
    const status: ConnectionStatus = {
      state: 'restricted',
      tabId: tab.id,
      reasonCode: 'RESTRICTED_URL',
      message: scriptability.reason ?? 'This page is restricted by browser policy.',
    };
    await saveTabConnectionStatus(tab.id, status);
    return status;
  }

  const operationId = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + timeoutMs;

  await createPendingOperation({
    operationId,
    operationType: 'CONNECTIVITY_CHECK',
    tabId: tab.id,
    frameId: 0,
    nonce,
    expectedOrigin: scriptability.origin,
    createdAt,
    expiresAt,
    status: 'injecting',
  });

  let injectionResults: Array<{ frameId?: number; documentId?: string }>;
  try {
    injectionResults = (await browser.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      files: ['/connectivity.js'],
    })) as Array<{ frameId?: number; documentId?: string }>;
  } catch (err) {
    const message = toErrorMessage(err);
    const shouldSaveTabStatus = await mutatePendingOperation(operationId, (op) => {
      if (!op || op.status !== 'injecting') {
        return { result: false };
      }
      return {
        next: { ...op, status: 'failed', failureReason: message },
        result: true,
      };
    });

    if (!shouldSaveTabStatus) {
      return {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'OPERATION_SUPERSEDED',
        message: 'Connectivity check was cancelled or superseded during script injection.',
      };
    }

    const isPermissionIssue =
      message.includes('Cannot access') ||
      message.includes('permission') ||
      message.includes('Extensions');
    const status: ConnectionStatus = isPermissionIssue
      ? {
          state: 'needs_gesture',
          tabId: tab.id,
          message: `Temporary activeTab access is missing or restricted (${message}). Click the PAFA toolbar icon on this tab and retry.`,
        }
      : {
          state: 'error',
          tabId: tab.id,
          reasonCode: 'INJECTION_FAILED',
          message: `Failed to inject connectivity script: ${message}`,
        };
    await saveTabConnectionStatus(tab.id, status);
    return status;
  }

  const mainInjection =
    injectionResults?.find((entry) => entry.frameId === 0) ?? injectionResults?.[0];
  const expectedDocumentId = mainInjection?.documentId;

  if (typeof expectedDocumentId !== 'string' || expectedDocumentId.length === 0) {
    const shouldSaveTabStatus = await mutatePendingOperation(operationId, (op) => {
      if (!op || op.status !== 'injecting') {
        return { result: false };
      }
      return {
        next: {
          ...op,
          status: 'failed',
          failureReason: 'Target top frame did not expose a verified documentId.',
        },
        result: true,
      };
    });

    const status: ConnectionStatus = {
      state: 'error',
      tabId: tab.id,
      reasonCode: shouldSaveTabStatus ? 'INJECTION_FAILED' : 'OPERATION_SUPERSEDED',
      message: shouldSaveTabStatus
        ? 'Content script injection did not return a valid documentId.'
        : 'Connectivity check was superseded or cancelled.',
    };
    if (shouldSaveTabStatus) {
      await saveTabConnectionStatus(tab.id, status);
    }
    return status;
  }

  const readyToPing = await mutatePendingOperation(operationId, (op) => {
    if (!op || op.status !== 'injecting') {
      return { result: false };
    }
    return {
      next: {
        ...op,
        expectedDocumentId,
        status: 'awaiting_ack',
      },
      result: true,
    };
  });

  if (!readyToPing) {
    return {
      state: 'error',
      tabId: tab.id,
      reasonCode: 'OPERATION_SUPERSEDED',
      message: 'Connectivity check was superseded or cancelled by navigation.',
    };
  }

  const remainingMs = Math.max(1, expiresAt - Date.now());
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const pingPromise = browser.tabs.sendMessage(
    tab.id,
    {
      type: 'PAFA_PING_CONTENT',
      operationId,
      nonce,
      expectedOrigin: scriptability.origin,
      expectedDocumentId,
      issuedAt: createdAt,
      expiresAt,
    },
    { frameId: 0, documentId: expectedDocumentId },
  );
  // Prevent unhandled rejection if timeout settles before sendMessage rejects
  void pingPromise.catch(() => undefined);

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error('CONNECTIVITY_HANDSHAKE_TIMEOUT'));
    }, remainingMs);
  });

  try {
    const pingResponse = await Promise.race([pingPromise, timeoutPromise]);

    const pingOk = Boolean(
      pingResponse &&
        typeof pingResponse === 'object' &&
        'ok' in pingResponse &&
        pingResponse.ok === true,
    );

    type VerifyOutcome =
      | { kind: 'superseded' }
      | { kind: 'timeout' }
      | { kind: 'unverified' }
      | { kind: 'verified'; ackData: NonNullable<PendingOperationRecord['ackData']> };

    const outcome = await mutatePendingOperation<VerifyOutcome>(operationId, (op) => {
      if (!op || op.status === 'cancelled') {
        return { result: { kind: 'superseded' as const } };
      }
      if (Date.now() > op.expiresAt) {
        return {
          next: { ...op, status: 'failed', failureReason: 'Handshake deadline exceeded.' },
          result: { kind: 'timeout' as const },
        };
      }
      if (
        !pingOk ||
        op.status !== 'acknowledged' ||
        !op.ackData ||
        op.ackData.documentId !== expectedDocumentId ||
        op.expectedDocumentId !== expectedDocumentId
      ) {
        return {
          next: { ...op, status: 'failed', failureReason: 'Content script did not acknowledge.' },
          result: { kind: 'unverified' as const },
        };
      }
      return {
        next: { ...op, status: 'consumed' },
        result: { kind: 'verified' as const, ackData: op.ackData },
      };
    });

    if (outcome.kind === 'superseded') {
      return {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'OPERATION_SUPERSEDED',
        message: 'Connectivity check was superseded or cancelled before completion.',
      };
    }

    if (outcome.kind !== 'verified') {
      const status: ConnectionStatus = {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'CONTENT_SCRIPT_TIMEOUT',
        message:
          outcome.kind === 'timeout'
            ? 'Connectivity check timed out waiting for verified acknowledgment.'
            : 'The page did not complete the verified round-trip handshake.',
      };
      await saveTabConnectionStatus(tab.id, status);
      return status;
    }

    // Re-check tab URL immediately before committing connected state in case of navigation race
    const currentTab = await getActiveTab(tab.id);
    if (!currentTab || currentTab.url !== tab.url) {
      const status: ConnectionStatus = {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'NAVIGATION_INTERRUPTED',
        message: 'Tab navigated while committing connectivity verification; stale result discarded.',
      };
      await clearTabConnectionStatus(tab.id);
      return status;
    }

    const opAfterCheck = await getPendingOperation(operationId);
    if (!opAfterCheck || opAfterCheck.status === 'cancelled') {
      return {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'OPERATION_SUPERSEDED',
        message: 'Connectivity check was invalidated by tab navigation before completion.',
      };
    }

    const verifiedStatus: ConnectionStatus = {
      state: 'connected',
      tabId: tab.id,
      report: {
        operationId,
        documentId: outcome.ackData.documentId,
        url: tab.url,
        origin: outcome.ackData.origin,
        title: outcome.ackData.title,
        readyState: outcome.ackData.readyState,
        visibilityState: outcome.ackData.visibilityState,
        checkedAt: new Date(outcome.ackData.acknowledgedAt).toISOString(),
        roundTripVerified: true,
      },
    };
    await saveTabConnectionStatus(tab.id, verifiedStatus);
    return verifiedStatus;
  } catch (err) {
    const errMsg = toErrorMessage(err);
    const isTimeout = errMsg === 'CONNECTIVITY_HANDSHAKE_TIMEOUT';

    const shouldCommitError = await mutatePendingOperation(operationId, (op) => {
      if (!op || op.status === 'cancelled' || op.status === 'consumed') {
        return { result: false };
      }
      return {
        next: { ...op, status: 'failed', failureReason: errMsg },
        result: true,
      };
    });

    if (!shouldCommitError) {
      return {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'OPERATION_SUPERSEDED',
        message: 'Connectivity check was cancelled or superseded by a newer event.',
      };
    }

    const status: ConnectionStatus = isTimeout
      ? {
          state: 'error',
          tabId: tab.id,
          reasonCode: 'CONTENT_SCRIPT_TIMEOUT',
          message: 'Connectivity check timed out before the content script acknowledged.',
        }
      : {
          state: 'error',
          tabId: tab.id,
          reasonCode: 'NAVIGATION_INTERRUPTED',
          message: `Tab connection interrupted before handshake completed (${errMsg}).`,
        };
    await saveTabConnectionStatus(tab.id, status);
    return status;
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}

async function buildPrivacySnapshot(
  storageIsolation: StorageIsolationStatus,
  launchDiagnostic: LaunchDiagnostic | null,
): Promise<PrivacySnapshot> {
  const granted = await browser.permissions.getAll();
  const manifest = browser.runtime.getManifest();
  const enforced =
    storageIsolation.state === 'enforced' &&
    storageIsolation.localEnforced &&
    storageIsolation.sessionEnforced &&
    isTrustedStorageAccessApplied();

  return {
    permissions: [...(granted.permissions ?? [])].sort(),
    origins: [...(granted.origins ?? [])].sort(),
    storageAccessLevelEnforced: enforced,
    storageIsolation,
    launchDiagnostic,
    minimumChromeVersion: manifest.minimum_chrome_version ?? '120',
    vaultStatus: 'not_implemented_phase_2',
  };
}

export async function handleRuntimeMessage(
  rawMessage: unknown,
  sender: SenderContext,
): Promise<ServiceWorkerResponse> {
  const classification = classifyMessageSender(sender, browser.runtime.id);
  if (classification.kind === 'rejected') {
    return {
      ok: false,
      code: 'UNAUTHORIZED_SENDER',
      message: classification.reason,
    };
  }

  const isolation = await ensureTrustedStorageAccessLevels();

  if (classification.kind === 'content_script') {
    const contentMsg = parseContentScriptMessage(rawMessage);
    if (!contentMsg) {
      return {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Rejected malformed or unauthorized content-script message.',
      };
    }

    if (isolation.state !== 'enforced') {
      return storageIsolationFailureResponse(isolation);
    }

    type AckOutcome = { accepted: boolean; reason?: string };

    const ackResult = await mutatePendingOperation<AckOutcome>(contentMsg.operationId, (op) => {
      if (!op || op.operationType !== 'CONNECTIVITY_CHECK') {
        return {
          result: {
            accepted: false,
            reason: 'No matching active connectivity operation for content-script acknowledgment.',
          },
        };
      }
      if (op.status !== 'awaiting_ack') {
        return {
          result: {
            accepted: false,
            reason: 'Connectivity acknowledgment was duplicated, replayed, or operation is inactive.',
          },
        };
      }
      if (Date.now() > op.expiresAt) {
        return {
          next: { ...op, status: 'failed', failureReason: 'Connectivity challenge expired.' },
          result: {
            accepted: false,
            reason: 'Connectivity challenge expired before acknowledgment arrived.',
          },
        };
      }
      if (
        op.tabId !== classification.tabId ||
        op.frameId !== classification.frameId ||
        !op.expectedDocumentId ||
        op.expectedDocumentId !== classification.documentId ||
        op.expectedOrigin !== classification.origin ||
        contentMsg.origin !== classification.origin ||
        op.nonce !== contentMsg.nonce
      ) {
        return {
          result: {
            accepted: false,
            reason:
              'Content-script handshake tab, frame, documentId, nonce, or origin did not match active challenge.',
          },
        };
      }

      return {
        next: {
          ...op,
          status: 'acknowledged',
          ackData: {
            documentId: classification.documentId,
            origin: classification.origin,
            title: sanitizeDocumentText(contentMsg.title, 250),
            readyState: contentMsg.readyState,
            visibilityState: contentMsg.visibilityState,
            acknowledgedAt: Date.now(),
          },
        },
        result: { accepted: true },
      };
    });

    if (!ackResult.accepted) {
      return {
        ok: false,
        code: 'UNAUTHORIZED_SENDER',
        message: ackResult.reason ?? 'Content-script acknowledgment rejected.',
      };
    }

    return { ok: true, accepted: true };
  }

  const uiRequest = parseTrustedUiRequest(rawMessage);
  if (!uiRequest) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      message: 'Malformed request from extension UI.',
    };
  }

  if (!isMessageTypeAuthorizedForRole(classification.role, uiRequest.type)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_SENDER',
      message: `Extension UI role '${classification.role}' is not authorized to invoke '${uiRequest.type}'.`,
    };
  }

  // Privacy snapshot reports actual isolation state even when enforcement failed/unavailable
  if (uiRequest.type === 'PAFA_GET_PRIVACY_SNAPSHOT') {
    const launchDiagnostic =
      isolation.state === 'enforced' ? await getLaunchDiagnostic() : null;
    const privacy = await buildPrivacySnapshot(isolation, launchDiagnostic);
    return { ok: true, privacy };
  }

  if (isolation.state !== 'enforced') {
    return storageIsolationFailureResponse(isolation);
  }

  try {
    switch (uiRequest.type) {
      case 'PAFA_GET_TAB_STATUS': {
        const status = await computeTabStatus();
        const launchDiagnostic = await getLaunchDiagnostic();
        return { ok: true, status, launchDiagnostic };
      }
      case 'PAFA_CHECK_TAB_CONNECTION': {
        const status = await runConnectionCheck();
        void browser.runtime
          .sendMessage({
            type: 'PAFA_TAB_CONTEXT_CHANGED',
            tabId: 'tabId' in status ? status.tabId : undefined,
            reason: 'tab_activated',
          })
          .catch(() => undefined);
        return { ok: true, status };
      }
      case 'PAFA_OPEN_DASHBOARD': {
        const baseUrl = browser.runtime.getURL('/dashboard.html');
        const targetUrl = uiRequest.route ? `${baseUrl}#${uiRequest.route}` : baseUrl;
        await browser.tabs.create({ url: targetUrl });
        return { ok: true };
      }
      case 'PAFA_DISMISS_LAUNCH_DIAGNOSTIC': {
        await clearLaunchDiagnostic();
        return { ok: true, launchDiagnostic: null };
      }
      case 'PAFA_GET_THEME': {
        const theme = await getThemePreference();
        return { ok: true, theme };
      }
      case 'PAFA_SET_THEME': {
        const validated = ThemeModeSchema.parse(uiRequest.mode);
        await setThemePreference(validated);
        return { ok: true, theme: validated };
      }
    }
  } catch (err) {
    if (err instanceof ProtectedStorageUnavailableError) {
      return storageIsolationFailureResponse(err.isolationStatus);
    }
    return {
      ok: false,
      code: 'INTERNAL_ERROR',
      message: toErrorMessage(err),
    };
  }
}
