import { invalidateTab } from './connections';
import { browser } from 'wxt/browser';
import { toErrorMessage } from '../shared/errors';
import type { LaunchDiagnostic } from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import {
  clearAuthorizedTab,
  clearLaunchDiagnostic,
  ensureTrustedStorageAccessLevels,
  getAuthorizedTab,
  recordAuthorizedTab,
  saveLaunchDiagnostic,
} from '../shared/storage';

export interface ActionClickOutcome {
  opened: boolean;
  diagnostic?: LaunchDiagnostic;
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
  try {
    if (!openTarget) throw new Error('Missing launch target');
    await browser.sidePanel.open(openTarget);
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

  invalidateTab(tabId);
  try {
    const isolation = await ensureTrustedStorageAccessLevels();
    if (isolation.state !== 'enforced') {
      return;
    }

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
}

export async function handleTabRemoved(tabId: number): Promise<void> {
  invalidateTab(tabId);
  try {
    const isolation = await ensureTrustedStorageAccessLevels();
    if (isolation.state === 'enforced') {
      await clearAuthorizedTab(tabId);
    }
  } catch (err) {
    console.error('[PAFA] Tab removal cleanup failed:', toErrorMessage(err));
  }
}
