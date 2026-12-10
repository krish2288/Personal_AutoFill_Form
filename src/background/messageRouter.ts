import { browser } from 'wxt/browser';
import { toErrorMessage } from '../shared/errors';
import type { ConnectionStatus, PrivacySnapshot, ServiceWorkerResponse } from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import {
  classifyMessageSender,
  parseContentScriptMessage,
  parseTrustedUiRequest,
  sanitizeDocumentText,
  type SenderContext,
} from '../shared/security';
import {
  clearPendingChallenge,
  ensureTrustedStorageAccessLevels,
  getAuthorizedTab,
  getLastConnectionStatus,
  getPendingChallenge,
  isTrustedStorageAccessApplied,
  saveLastConnectionStatus,
  setPendingChallenge,
} from '../shared/storage';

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

export async function computeTabStatus(targetTabId?: number): Promise<ConnectionStatus> {
  const tab = await getActiveTab(targetTabId);
  if (!tab || typeof tab.id !== 'number') {
    return {
      state: 'error',
      reasonCode: 'NO_ACTIVE_TAB',
      message: 'No active browser tab was found in the current window.',
    };
  }

  const last = await getLastConnectionStatus();
  if (last.state === 'connected' && last.tabId === tab.id) {
    if (!tab.url) {
      return {
        state: 'needs_gesture',
        tabId: tab.id,
        message:
          'Active tab access was reset or is not yet granted. Click the PAFA toolbar icon on this tab, then run Check Connection.',
      };
    }
    const scriptability = evaluateUrlScriptability(tab.url);
    if (!scriptability.scriptable) {
      return {
        state: 'restricted',
        tabId: tab.id,
        reasonCode: 'RESTRICTED_URL',
        message: scriptability.reason ?? 'This page cannot be accessed by extensions.',
      };
    }
    if (scriptability.origin === last.report.origin) {
      return last;
    }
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

  return {
    state: 'idle',
    message: `Tab authorized for ${scriptability.origin}. Click Check Connection to verify content-script connectivity.`,
  };
}

export async function runConnectionCheck(targetTabId?: number): Promise<ConnectionStatus> {
  const tab = await getActiveTab(targetTabId);
  if (!tab || typeof tab.id !== 'number') {
    const status: ConnectionStatus = {
      state: 'error',
      reasonCode: 'NO_ACTIVE_TAB',
      message: 'No active tab found to check.',
    };
    await saveLastConnectionStatus(status);
    return status;
  }

  if (!tab.url) {
    const status: ConnectionStatus = {
      state: 'needs_gesture',
      tabId: tab.id,
      message:
        'activeTab access is not active on this tab. Click the PAFA toolbar icon on the tab first, or verify a supported webpage is focused.',
    };
    await saveLastConnectionStatus(status);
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
    await saveLastConnectionStatus(status);
    return status;
  }

  const nonce = crypto.randomUUID();
  await setPendingChallenge({
    tabId: tab.id,
    nonce,
    expectedOrigin: scriptability.origin,
    createdAt: Date.now(),
    acknowledged: false,
  });

  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      files: ['/connectivity.js'],
    });
  } catch (err) {
    await clearPendingChallenge();
    const message = toErrorMessage(err);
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
    await saveLastConnectionStatus(status);
    return status;
  }

  try {
    const pingResponse = await browser.tabs.sendMessage(
      tab.id,
      {
        type: 'PAFA_PING_CONTENT',
        nonce,
        expectedOrigin: scriptability.origin,
      },
      { frameId: 0 },
    );

    const challengeAfter = await getPendingChallenge();
    await clearPendingChallenge();

    const pingOk = Boolean(
      pingResponse && typeof pingResponse === 'object' && 'ok' in pingResponse && pingResponse.ok,
    );

    if (
      !pingOk ||
      !challengeAfter ||
      !challengeAfter.acknowledged ||
      challengeAfter.nonce !== nonce
    ) {
      const status: ConnectionStatus = {
        state: 'error',
        tabId: tab.id,
        reasonCode: 'CONTENT_SCRIPT_TIMEOUT',
        message: 'The page did not complete the verified round-trip handshake.',
      };
      await saveLastConnectionStatus(status);
      return status;
    }

    return await getLastConnectionStatus();
  } catch (err) {
    await clearPendingChallenge();
    const status: ConnectionStatus = {
      state: 'error',
      tabId: tab.id,
      reasonCode: 'NAVIGATION_INTERRUPTED',
      message: `Tab connection interrupted before handshake completed (${toErrorMessage(err)}).`,
    };
    await saveLastConnectionStatus(status);
    return status;
  }
}

async function buildPrivacySnapshot(): Promise<PrivacySnapshot> {
  const granted = await browser.permissions.getAll();
  const manifest = browser.runtime.getManifest();
  return {
    permissions: [...(granted.permissions ?? [])].sort(),
    origins: [...(granted.origins ?? [])].sort(),
    storageAccessLevelEnforced: isTrustedStorageAccessApplied(),
    minimumChromeVersion: manifest.minimum_chrome_version ?? '120',
    vaultStatus: 'not_implemented_phase_2',
  };
}

export async function handleRuntimeMessage(
  rawMessage: unknown,
  sender: SenderContext,
): Promise<ServiceWorkerResponse> {
  await ensureTrustedStorageAccessLevels();
  const classification = classifyMessageSender(sender, browser.runtime.id);

  if (classification.kind === 'rejected') {
    return {
      ok: false,
      code: 'UNAUTHORIZED_SENDER',
      message: classification.reason,
    };
  }

  if (classification.kind === 'content_script') {
    const contentMsg = parseContentScriptMessage(rawMessage);
    if (!contentMsg) {
      return {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Rejected malformed or unauthorized content-script message.',
      };
    }

    const pending = await getPendingChallenge();
    if (
      !pending ||
      pending.tabId !== classification.tabId ||
      pending.nonce !== contentMsg.nonce ||
      pending.expectedOrigin !== classification.origin ||
      contentMsg.origin !== classification.origin
    ) {
      return {
        ok: false,
        code: 'UNAUTHORIZED_SENDER',
        message: 'Content-script handshake token or origin did not match active challenge.',
      };
    }

    const status: ConnectionStatus = {
      state: 'connected',
      tabId: classification.tabId,
      report: {
        origin: classification.origin,
        title: sanitizeDocumentText(contentMsg.title, 250),
        readyState: contentMsg.readyState,
        visibilityState: contentMsg.visibilityState,
        checkedAt: new Date().toISOString(),
        roundTripVerified: true,
      },
    };

    await setPendingChallenge({ ...pending, acknowledged: true });
    await saveLastConnectionStatus(status);
    return { ok: true, status };
  }

  const uiRequest = parseTrustedUiRequest(rawMessage);
  if (!uiRequest) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      message: 'Malformed request from extension UI.',
    };
  }

  switch (uiRequest.type) {
    case 'PAFA_GET_TAB_STATUS': {
      const status = await computeTabStatus();
      return { ok: true, status };
    }
    case 'PAFA_CHECK_TAB_CONNECTION': {
      const status = await runConnectionCheck();
      void browser.runtime
        .sendMessage({ type: 'PAFA_TAB_CONTEXT_CHANGED' })
        .catch(() => undefined);
      return { ok: true, status };
    }
    case 'PAFA_OPEN_DASHBOARD': {
      const baseUrl = browser.runtime.getURL('/dashboard.html');
      const targetUrl = uiRequest.route
        ? `${baseUrl}#${encodeURIComponent(uiRequest.route)}`
        : baseUrl;
      await browser.tabs.create({ url: targetUrl });
      return { ok: true };
    }
    case 'PAFA_GET_PRIVACY_SNAPSHOT': {
      const privacy = await buildPrivacySnapshot();
      return { ok: true, privacy };
    }
  }
}
