import { browser } from 'wxt/browser';
import {
  handleActionClicked,
  handleTabRemoved,
  handleTabUpdated,
} from '../background/lifecycle';
import { handleRuntimeMessage } from '../background/messageRouter';
import { toErrorMessage } from '../shared/errors';
import type { ServiceWorkerResponse } from '../shared/messages';
import type { SenderContext } from '../shared/security';
import { ensureTrustedStorageAccessLevels } from '../shared/storage';

export default defineBackground(() => {
  void ensureTrustedStorageAccessLevels();

  browser.runtime.onInstalled.addListener(() => {
    void ensureTrustedStorageAccessLevels({ force: true });
  });

  browser.runtime.onStartup.addListener(() => {
    void ensureTrustedStorageAccessLevels({ force: true });
  });

  // OD-002: Direct Side Panel launch on toolbar click while establishing temporary activeTab access
  browser.action.onClicked.addListener((tab) => {
    void handleActionClicked(tab);
  });

  browser.tabs.onActivated.addListener((activeInfo) => {
    void browser.runtime
      .sendMessage({
        type: 'PAFA_TAB_CONTEXT_CHANGED',
        tabId: activeInfo.tabId,
        reason: 'tab_activated',
      })
      .catch(() => undefined);
  });

  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    void handleTabUpdated(tabId, changeInfo, tab);
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void handleTabRemoved(tabId);
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
