import { browser } from 'wxt/browser';
import { handleRuntimeMessage } from '../background/messageRouter';
import { toErrorMessage } from '../shared/errors';
import type { ServiceWorkerResponse } from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import type { SenderContext } from '../shared/security';
import {
  clearAuthorizedTab,
  ensureTrustedStorageAccessLevels,
  recordAuthorizedTab,
} from '../shared/storage';

export default defineBackground(() => {
  void ensureTrustedStorageAccessLevels();

  browser.runtime.onInstalled.addListener(() => {
    void ensureTrustedStorageAccessLevels();
  });

  browser.runtime.onStartup.addListener(() => {
    void ensureTrustedStorageAccessLevels();
  });

  // OD-002: Direct Side Panel launch on toolbar click while establishing temporary activeTab access
  browser.action.onClicked.addListener((tab) => {
    if (typeof tab.windowId === 'number') {
      void browser.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
    }
    if (typeof tab.id === 'number') {
      const scriptability = evaluateUrlScriptability(tab.url);
      if (scriptability.scriptable && scriptability.origin) {
        void recordAuthorizedTab({
          tabId: tab.id,
          origin: scriptability.origin,
          grantedAt: Date.now(),
        });
      }
      void browser.runtime
        .sendMessage({ type: 'PAFA_TAB_CONTEXT_CHANGED', tabId: tab.id })
        .catch(() => undefined);
    }
  });

  browser.tabs.onActivated.addListener((activeInfo) => {
    void browser.runtime
      .sendMessage({ type: 'PAFA_TAB_CONTEXT_CHANGED', tabId: activeInfo.tabId })
      .catch(() => undefined);
  });

  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading' || changeInfo.url) {
      void clearAuthorizedTab(tabId);
      void browser.runtime
        .sendMessage({ type: 'PAFA_TAB_CONTEXT_CHANGED', tabId })
        .catch(() => undefined);
    }
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void clearAuthorizedTab(tabId);
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      message &&
      typeof message === 'object' &&
      'type' in message &&
      (message as { type?: unknown }).type === 'PAFA_TAB_CONTEXT_CHANGED'
    ) {
      return undefined;
    }

    void handleRuntimeMessage(message, sender as SenderContext)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          code: 'INTERNAL_ERROR',
          message: toErrorMessage(err),
        } satisfies ServiceWorkerResponse);
      });

    return true;
  });
});
