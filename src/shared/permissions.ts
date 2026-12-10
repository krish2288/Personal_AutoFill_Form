const RESTRICTED_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'chrome-search:',
  'chrome-untrusted:',
  'devtools:',
  'edge:',
  'extension:',
  'about:',
  'view-source:',
  'data:',
  'blob:',
  'file:',
  'javascript:',
  'moz-extension:',
]);

function isRestrictedExtensionStoreUrl(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (host === 'chromewebstore.google.com') {
    return true;
  }
  if (host === 'chrome.google.com' && (path === '/webstore' || path.startsWith('/webstore/'))) {
    return true;
  }
  if (
    host === 'microsoftedge.microsoft.com' &&
    (path === '/addons' || path.startsWith('/addons/'))
  ) {
    return true;
  }
  return false;
}

export interface UrlScriptabilityResult {
  scriptable: boolean;
  origin: string | null;
  reason?: string;
}

/**
 * Evaluates whether a tab URL is eligible for activeTab script injection.
 * Restricted browser internal pages, file URLs, and extension web stores are rejected cleanly.
 */
export function evaluateUrlScriptability(rawUrl: string | undefined): UrlScriptabilityResult {
  if (!rawUrl) {
    return {
      scriptable: false,
      origin: null,
      reason:
        'Tab URL is unavailable. Click the PAFA toolbar icon on this tab to grant temporary activeTab access.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      scriptable: false,
      origin: null,
      reason: 'The active tab URL could not be parsed.',
    };
  }

  if (RESTRICTED_PROTOCOLS.has(parsed.protocol)) {
    return {
      scriptable: false,
      origin: parsed.origin === 'null' ? null : parsed.origin,
      reason: `Browser-restricted page (${parsed.protocol}) cannot be accessed by extensions.`,
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      scriptable: false,
      origin: null,
      reason: `Unsupported URL protocol (${parsed.protocol}). Only http/https pages are supported.`,
    };
  }

  if (!parsed.hostname || parsed.origin === 'null') {
    return {
      scriptable: false,
      origin: null,
      reason: 'The active tab URL does not expose a valid origin for extension scripts.',
    };
  }

  if (isRestrictedExtensionStoreUrl(parsed)) {
    return {
      scriptable: false,
      origin: parsed.origin,
      reason: 'Browser extension store pages are restricted by browser security policy.',
    };
  }

  return {
    scriptable: true,
    origin: parsed.origin,
  };
}
