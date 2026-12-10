import { computeTabStatus, runConnectionCheck } from './connections';
import { browser } from 'wxt/browser';
import { toErrorMessage } from '../shared/errors';
import {
  ThemeModeSchema,
  type LaunchDiagnostic,
  type PrivacySnapshot,
  type ServiceWorkerResponse,
  type StorageIsolationStatus,
} from '../shared/messages';
import {
  classifyMessageSender,
  isMessageTypeAuthorizedForRole,
  parseTrustedUiRequest,
  type SenderContext,
} from '../shared/security';
import {
  clearLaunchDiagnostic,
  ensureTrustedStorageAccessLevels,
  getLaunchDiagnostic,
  getThemePreference,
  isTrustedStorageAccessApplied,
  ProtectedStorageUnavailableError,
  publishConnectionChangedSignal,
  setThemePreference,
} from '../shared/storage';

export { runConnectionCheck } from './connections';

function storageIsolationFailureResponse(isolation: StorageIsolationStatus): ServiceWorkerResponse {
  return { ok: false, code: 'STORAGE_ISOLATION_FAILED',
    message: isolation.reason ?? 'Protected storage is unavailable.',
    recoveryHint: 'Reload the extension and retry.' };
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

  if (classification.kind === 'content_script') {
    return { ok: false, code: 'INVALID_PAYLOAD', message: 'Rejected malformed or unauthorized content-script message.' };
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

  if (uiRequest.type === 'PAFA_CHECK_TAB_CONNECTION') {
    try {
      const status = await runConnectionCheck({
        windowId: uiRequest.windowId,
        tabId: uiRequest.tabId,
      });
      // A change hint only. The authoritative status never crosses an async storage write.
      if (isTrustedStorageAccessApplied()) {
        void publishConnectionChangedSignal({
          tabId: 'tabId' in status ? status.tabId : uiRequest.tabId,
          windowId: uiRequest.windowId,
        }).catch(() => undefined);
      }
      return { ok: true, status };
    } catch (err) {
      if (err instanceof ProtectedStorageUnavailableError) return storageIsolationFailureResponse(err.isolationStatus);
      return { ok: false, code: 'INTERNAL_ERROR', message: 'Unable to check the active tab.' };
    }
  }
  const isolation = await ensureTrustedStorageAccessLevels();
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
        const status = await computeTabStatus({
          windowId: uiRequest.windowId,
          tabId: uiRequest.tabId,
        });
        const launchDiagnostic = await getLaunchDiagnostic();
        return { ok: true, status, launchDiagnostic };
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
