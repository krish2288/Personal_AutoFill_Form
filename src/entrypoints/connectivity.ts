import { browser } from 'wxt/browser';
import { BackgroundToContentMessageSchema } from '../shared/messages';
import { sanitizeDocumentText } from '../shared/security';

const LISTENER_GUARD = Symbol.for('pafa.phase1.connectivity.listener');

export default defineUnlistedScript(() => {
  const globalStore = globalThis as Record<symbol, boolean | undefined>;
  if (globalStore[LISTENER_GUARD]) {
    return;
  }
  globalStore[LISTENER_GUARD] = true;

  browser.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) {
      return undefined;
    }

    const parsed = BackgroundToContentMessageSchema.safeParse(rawMessage);
    if (!parsed.success) {
      return undefined;
    }

    const { nonce, expectedOrigin } = parsed.data;
    const currentOrigin = window.location.origin;

    if (currentOrigin !== expectedOrigin) {
      sendResponse({ ok: false, reason: 'Origin mismatch during connectivity check.' });
      return undefined;
    }

    const title = sanitizeDocumentText(document.title || 'Untitled page', 250);
    const readyState = document.readyState;
    const visibilityState = document.visibilityState;

    void (async () => {
      try {
        const ackResponse = await browser.runtime.sendMessage({
          type: 'PAFA_CONTENT_ACK',
          nonce,
          origin: currentOrigin,
          title,
          readyState,
          visibilityState,
        });
        sendResponse({
          ok: Boolean(ackResponse && typeof ackResponse === 'object' && 'ok' in ackResponse && ackResponse.ok),
        });
      } catch (err) {
        sendResponse({
          ok: false,
          reason: err instanceof Error ? err.message : 'Connectivity acknowledgment failed.',
        });
      }
    })();

    return true;
  });
});
