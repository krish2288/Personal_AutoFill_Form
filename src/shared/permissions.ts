const RESTRICTED_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'edge:',
  'about:',
  'devtools:',
  'view-source:',
  'data:',
  'javascript:',
  'blob:',
  'file:',
]);

const RESTRICTED_STORE_PREFIXES = [
  'https://chromewebstore.google.com',
  'https://chrome.google.com/webstore',
  'https://microsoftedge.microsoft.com/addons',
];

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

  const normalizedHref = parsed.href.toLowerCase();
  for (const storePrefix of RESTRICTED_STORE_PREFIXES) {
    if (normalizedHref.startsWith(storePrefix)) {
      return {
        scriptable: false,
        origin: parsed.origin,
        reason: 'Browser extension store pages are restricted by browser security policy.',
      };
    }
  }

  return {
    scriptable: true,
    origin: parsed.origin,
  };
}
