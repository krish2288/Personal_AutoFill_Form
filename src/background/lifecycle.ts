import { browser } from 'wxt/browser';
import { toErrorMessage } from '../shared/errors';
import type { BackgroundToUiEvent, LaunchDiagnostic } from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import {
  cancelPendingOperationsForTab,
  clearAuthorizedTab,
  clearLaunchDiagnostic,
  clearTabConnectionStatus,
  ensureTrustedStorageAccessLevels,
  getAuthorizedTab,
  recordAuthorizedTab,
  saveLaunchDiagnostic,
} from '../shared/storage';

export interface ActionClickOutcome {
  opened: boolean;
  diagnostic?: LaunchDiagnostic;
}

function broadcastTabContextChanged(event: Omit<BackgroundToUiEvent, 'type'>): void {
  void browser.runtime
    .sendMessage({
      type: 'PAFA_TAB_CONTEXT_CHANGED',
      ...event,
    } satisfies BackgroundToUiEvent)
    .catch(() => undefined);
}

/**
 * OD-002 + CX-P1-06: Initiates sidePanel.open synchronously during the browser user gesture
 * while recording temporary activeTab authorization or sanitized launch failure diagnostics.
 */
export async function handleActionClicked(
  tab: Partial<Pick<globalThis.Browser.tabs.Tab, 'id' | 'windowId' | 'url'>>,
): Promise<ActionClickOutcome> {
  const openTarget =
    typeof tab.windowId === 'number'
      ? { windowId: tab.windowId }
      : typeof tab.id === 'number'
        ? { tabId: tab.id }
        : null;

  // Trigger sidePanel.open synchronously before awaiting storage so Chrome's user gesture is preserved
  const openPromise = openTarget
    ? browser.sidePanel.open(openTarget)
    : Promise.reject(new Error('No windowId or tabId was provided by the browser toolbar event.'));

  try {
    await openPromise;
  } catch (err) {
    const diagnostic: LaunchDiagnostic = {
      code: 'SIDEPANEL_OPEN_FAILED',
      message: `Unable to open PAFA Side Panel automatically: ${toErrorMessage(err)}`,
      recoveryHint:
        'Click the PAFA toolbar icon on a standard browser window, or open the Side Panel menu and select PAFA.',
      occurredAt: Date.now(),
    };
    console.error('[PAFA] Side panel launch failed:', diagnostic.message);

    try {
      const isolation = await ensureTrustedStorageAccessLevels();
      if (isolation.state === 'enforced') {
        await saveLaunchDiagnostic(diagnostic);
      }
    } catch (storageErr) {
      console.error('[PAFA] Could not persist launch diagnostic:', toErrorMessage(storageErr));
    }

    broadcastTabContextChanged({
      tabId: typeof tab.id === 'number' ? tab.id : undefined,
      reason: 'launch_diagnostic',
    });
    return { opened: false, diagnostic };
  }

  try {
    const isolation = await ensureTrustedStorageAccessLevels();
    if (isolation.state === 'enforced') {
      await clearLaunchDiagnostic();
      if (typeof tab.id === 'number') {
        const scriptability = evaluateUrlScriptability(tab.url);
        if (scriptability.scriptable && scriptability.origin) {
          await recordAuthorizedTab({
            tabId: tab.id,
            origin: scriptability.origin,
            grantedAt: Date.now(),
          });
        }
      }
    }
  } catch (err) {
    console.error('[PAFA] Post-launch storage update failed:', toErrorMessage(err));
  }

  broadcastTabContextChanged({
    tabId: typeof tab.id === 'number' ? tab.id : undefined,
    reason: 'tab_activated',
  });
  return { opened: true };
}

/**
 * CX-P1-04: Invalidates document-bound connection status and cancels in-flight checks
 * whenever navigation occurs (including same-origin loads and SPA URL updates).
 */
export async function handleTabUpdated(
  tabId: number,
  changeInfo: { status?: string; url?: string },
  tab?: Pick<globalThis.Browser.tabs.Tab, 'url'>,
): Promise<void> {
  if (changeInfo.status !== 'loading' && typeof changeInfo.url !== 'string') {
    return;
  }

  try {
    const isolation = await ensureTrustedStorageAccessLevels();
    if (isolation.state !== 'enforced') {
      return;
    }

    await cancelPendingOperationsForTab(tabId, 'Navigation interrupted active connectivity check.');
    await clearTabConnectionStatus(tabId);

    const existingAuth = await getAuthorizedTab(tabId);
    if (existingAuth) {
      const nextUrl = changeInfo.url ?? tab?.url;
      const nextScriptability = evaluateUrlScriptability(nextUrl);
      if (!nextScriptability.scriptable || nextScriptability.origin !== existingAuth.origin) {
        await clearAuthorizedTab(tabId);
      }
    }
  } catch (err) {
    console.error('[PAFA] Tab navigation cleanup failed:', toErrorMessage(err));
  }

  broadcastTabContextChanged({ tabId, reason: 'tab_updated' });
}

export async function handleTabRemoved(tabId: number): Promise<void> {
  try {
    const isolation = await ensureTrustedStorageAccessLevels();
    if (isolation.state === 'enforced') {
      await cancelPendingOperationsForTab(tabId, 'Tab was closed.');
      await clearTabConnectionStatus(tabId);
      await clearAuthorizedTab(tabId);
    }
  } catch (err) {
    console.error('[PAFA] Tab removal cleanup failed:', toErrorMessage(err));
  }

  broadcastTabContextChanged({ tabId, reason: 'tab_removed' });
}
