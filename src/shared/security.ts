import {
  ContentScriptMessageSchema,
  TrustedUiRequestSchema,
  type ContentScriptMessage,
  type TrustedUiRequest,
} from './messages';

export interface SenderContext {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  documentId?: string;
  tab?: {
    id?: number;
    url?: string;
  };
}

export type SenderClassification =
  | { kind: 'trusted_ui'; senderUrl: string }
  | { kind: 'content_script'; tabId: number; frameId: number; origin: string; documentId?: string }
  | { kind: 'rejected'; reason: string };

/**
 * Verifies Chrome/WXT MessageSender origin and context boundaries.
 * Distinguishes trusted extension UI pages (including Dashboard tabs where sender.tab is set)
 * from untrusted webpage content scripts.
 */
export function classifyMessageSender(
  sender: SenderContext,
  ownExtensionId: string,
): SenderClassification {
  if (!sender.id || sender.id !== ownExtensionId) {
    return { kind: 'rejected', reason: 'Sender extension ID mismatch.' };
  }

  const expectedExtensionOrigin = `chrome-extension://${ownExtensionId}`;
  const expectedPrefix = `${expectedExtensionOrigin}/`;
  const senderUrl = sender.url ?? '';

  // Trusted extension UI pages (Side Panel has no sender.tab; Dashboard opened in a tab DOES have sender.tab)
  if (senderUrl.startsWith(expectedPrefix)) {
    if (sender.origin && sender.origin !== expectedExtensionOrigin) {
      return { kind: 'rejected', reason: 'Extension page origin mismatch.' };
    }
    if (typeof sender.frameId === 'number' && sender.frameId !== 0) {
      return { kind: 'rejected', reason: 'Subframe extension UI messages are rejected.' };
    }
    return { kind: 'trusted_ui', senderUrl };
  }

  // Otherwise, messages from a webpage tab (content script) must satisfy strict tab/frame/origin checks
  if (sender.tab) {
    if (typeof sender.tab.id !== 'number' || sender.tab.id < 0) {
      return { kind: 'rejected', reason: 'Missing valid tab ID on content sender.' };
    }
    if (sender.frameId !== 0) {
      return { kind: 'rejected', reason: 'Subframe messages are not authorized in Phase 1.' };
    }
    const senderOrigin = sender.origin ?? safeOriginFromUrl(sender.url);
    if (!senderOrigin) {
      return { kind: 'rejected', reason: 'Content script sender origin could not be verified.' };
    }
    return {
      kind: 'content_script',
      tabId: sender.tab.id,
      frameId: sender.frameId,
      origin: senderOrigin,
      documentId: sender.documentId,
    };
  }

  return { kind: 'rejected', reason: 'Sender is not an extension UI page.' };
}

export function parseTrustedUiRequest(raw: unknown): TrustedUiRequest | null {
  const result = TrustedUiRequestSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function parseContentScriptMessage(raw: unknown): ContentScriptMessage | null {
  const result = ContentScriptMessageSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function sanitizeDocumentText(value: string, maxLength = 250): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function safeOriginFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === 'null' ? null : parsed.origin;
  } catch {
    return null;
  }
}
