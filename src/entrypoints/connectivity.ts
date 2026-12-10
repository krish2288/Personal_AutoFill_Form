import { browser } from 'wxt/browser';
import { BackgroundToContentMessageSchema } from '../shared/messages';
import {
  isTrustedBackgroundSender,
  sanitizeDocumentText,
  type SenderContext,
} from '../shared/security';

const LISTENER_GUARD = Symbol.for('pafa.phase1.connectivity.listener');

export default defineUnlistedScript(() => {
  const globalStore = globalThis as Record<symbol, boolean | undefined>;
  if (globalStore[LISTENER_GUARD]) {
    return;
  }
  globalStore[LISTENER_GUARD] = true;

  browser.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    if (!isTrustedBackgroundSender(sender as SenderContext, browser.runtime.id)) {
      return undefined;
    }

    const parsed = BackgroundToContentMessageSchema.safeParse(rawMessage);
    if (!parsed.success) {
      return undefined;
    }

    if (window !== window.top) {
      sendResponse({ ok: false, reason: 'Subframe connectivity execution is disabled.' });
      return undefined;
    }

    if (parsed.data.type === 'PAFA_PROBE_LIVENESS') {
      sendResponse({
        alive: true,
        expectedDocumentId: parsed.data.expectedDocumentId,
        origin: window.location.origin,
        url: window.location.href,
      });
      return undefined;
    }

    const { operationId, nonce, expectedOrigin, expiresAt } = parsed.data;
    const currentOrigin = window.location.origin;

    if (Date.now() > expiresAt) {
      sendResponse({ ok: false, reason: 'Connectivity challenge expired before execution.' });
      return undefined;
    }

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
          operationId,
          nonce,
          origin: currentOrigin,
          title,
          readyState,
          visibilityState,
        });
        const accepted = Boolean(
          ackResponse &&
            typeof ackResponse === 'object' &&
            'ok' in ackResponse &&
            ackResponse.ok === true &&
            'accepted' in ackResponse &&
            ackResponse.accepted === true,
        );
        sendResponse({ ok: accepted, operationId });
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
