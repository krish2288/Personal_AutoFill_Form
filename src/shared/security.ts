import {
  BackgroundToUiEventSchema,
  ContentScriptMessageSchema,
  TrustedUiRequestSchema,
  type BackgroundToUiEvent,
  type ContentScriptMessage,
  type TrustedUiRequest,
} from './messages';

export type ExtensionUiRole = 'sidepanel' | 'dashboard';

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
  | { kind: 'trusted_ui'; role: ExtensionUiRole; senderUrl: string }
  | {
      kind: 'content_script';
      tabId: number;
      frameId: number;
      origin: string;
      documentId: string;
    }
  | { kind: 'rejected'; reason: string };

const EXTENSION_UI_ROLE_BY_PATH: Readonly<Record<string, ExtensionUiRole>> = {
  '/sidepanel.html': 'sidepanel',
  '/dashboard.html': 'dashboard',
};

const ALLOWED_UI_MESSAGE_TYPES: Readonly<
  Record<ExtensionUiRole, ReadonlySet<TrustedUiRequest['type']>>
> = {
  sidepanel: new Set([
    'PAFA_GET_TAB_STATUS',
    'PAFA_CHECK_TAB_CONNECTION',
    'PAFA_OPEN_DASHBOARD',
    'PAFA_DISMISS_LAUNCH_DIAGNOSTIC',
    'PAFA_GET_THEME',
    'PAFA_SET_THEME',
  ]),
  dashboard: new Set([
    'PAFA_GET_PRIVACY_SNAPSHOT',
    'PAFA_DISMISS_LAUNCH_DIAGNOSTIC',
    'PAFA_GET_THEME',
    'PAFA_SET_THEME',
  ]),
};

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
  const senderUrl = sender.url ?? '';

  // Trusted extension UI pages (Side Panel has no sender.tab; Dashboard opened in a tab DOES have sender.tab)
  if (senderUrl.startsWith('chrome-extension://')) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(senderUrl);
    } catch {
      return { kind: 'rejected', reason: 'Extension page URL could not be parsed.' };
    }

    if (
      parsedUrl.protocol !== 'chrome-extension:' ||
      parsedUrl.hostname !== ownExtensionId ||
      parsedUrl.username !== '' ||
      parsedUrl.password !== '' ||
      parsedUrl.port !== '' ||
      (parsedUrl.origin !== 'null' && parsedUrl.origin !== expectedExtensionOrigin)
    ) {
      return { kind: 'rejected', reason: 'Extension page origin mismatch.' };
    }

    if (sender.origin !== expectedExtensionOrigin) {
      return { kind: 'rejected', reason: 'Missing or mismatched extension sender origin.' };
    }

    if (sender.tab) {
      if (sender.frameId !== 0) {
        return { kind: 'rejected', reason: 'Subframe or unverified tab UI messages are rejected.' };
      }
    } else if (typeof sender.frameId === 'number' && sender.frameId !== 0) {
      return { kind: 'rejected', reason: 'Subframe extension UI messages are rejected.' };
    }

    const role = EXTENSION_UI_ROLE_BY_PATH[parsedUrl.pathname];
    if (!role) {
      return {
        kind: 'rejected',
        reason: `Extension path '${parsedUrl.pathname}' is not an authorized UI entrypoint.`,
      };
    }

    return { kind: 'trusted_ui', role, senderUrl };
  }

  // Otherwise, messages from a webpage tab (content script) must satisfy strict tab/frame/document/origin checks
  if (sender.tab) {
    if (typeof sender.tab.id !== 'number' || sender.tab.id < 0) {
      return { kind: 'rejected', reason: 'Missing valid tab ID on content sender.' };
    }
    if (sender.frameId !== 0) {
      return { kind: 'rejected', reason: 'Subframe messages are not authorized in Phase 1.' };
    }
    if (typeof sender.documentId !== 'string' || sender.documentId.length === 0) {
      return { kind: 'rejected', reason: 'Missing documentId on content script sender.' };
    }
    const urlOrigin = safeOriginFromUrl(sender.url);
    const senderOrigin = sender.origin ?? urlOrigin;
    if (!senderOrigin) {
      return { kind: 'rejected', reason: 'Content script sender origin could not be verified.' };
    }
    if (urlOrigin && senderOrigin !== urlOrigin) {
      return { kind: 'rejected', reason: 'Content script sender origin did not match URL origin.' };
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

export function isMessageTypeAuthorizedForRole(
  role: ExtensionUiRole,
  messageType: TrustedUiRequest['type'],
): boolean {
  return ALLOWED_UI_MESSAGE_TYPES[role].has(messageType);
}

export function isTrustedBackgroundSender(
  sender: SenderContext,
  ownExtensionId: string,
): boolean {
  if (!sender.id || sender.id !== ownExtensionId) {
    return false;
  }
  if (sender.tab !== undefined) {
    return false;
  }
  const expectedOrigin = `chrome-extension://${ownExtensionId}`;
  if (sender.origin !== undefined && sender.origin !== expectedOrigin) {
    return false;
  }
  if (sender.url !== undefined && !sender.url.startsWith(`${expectedOrigin}/`)) {
    return false;
  }
  return true;
}

export function parseTrustedUiRequest(raw: unknown): TrustedUiRequest | null {
  const result = TrustedUiRequestSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function parseContentScriptMessage(raw: unknown): ContentScriptMessage | null {
  const result = ContentScriptMessageSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function parseBackgroundToUiEvent(raw: unknown): BackgroundToUiEvent | null {
  const result = BackgroundToUiEventSchema.safeParse(raw);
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
