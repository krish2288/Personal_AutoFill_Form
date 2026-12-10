import { browser } from 'wxt/browser';
import { z } from 'zod';
import { ConnectionStatusSchema, type ConnectionStatus } from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import {
  assertProtectedStorageReady,
  clearAuthorizedTab,
  getAuthorizedTab,
} from '../shared/storage';

const MAX_CHECKS = 64;
const DEADLINE_MS = 5000;

export type TabTarget = number | { windowId?: number; tabId?: number };

type ParsedTarget = { windowId?: number; tabId?: number };
type LookupResult =
  | { ok: true; tab: globalThis.Browser.tabs.Tab }
  | { ok: false; status: ConnectionStatus };

type Reason = 'OPERATION_SUPERSEDED' | 'CONTENT_SCRIPT_TIMEOUT' | 'NAVIGATION_INTERRUPTED';
class Interrupted extends Error {
  constructor(readonly code: Reason) {
    super(code);
  }
}

interface Check {
  sequence: number;
  tabId?: number;
  cancel: (reason: Reason) => void;
  result?: ConnectionStatus;
  excludedTabs: Set<number>;
}

// Worker lifetime is the authority boundary. Dropping this cache requires a fresh check.
const tabs = new Map<number, Check>();
const preparing = new Set<Check>();
let sequence = 0;

function parseTarget(target?: TabTarget): ParsedTarget {
  if (typeof target === 'number') {
    return { tabId: target };
  }
  return target ?? {};
}

function excludePreparing(check: Check, id: number, reason: Reason): void {
  if (check.tabId === id) {
    check.cancel(reason);
  } else if (check.tabId === undefined) {
    check.excludedTabs.add(id);
    if (check.excludedTabs.size >= MAX_CHECKS) {
      check.cancel(reason);
    }
  }
}

export function invalidateTab(tabId: number): void {
  tabs.get(tabId)?.cancel('NAVIGATION_INTERRUPTED');
  tabs.delete(tabId);
  for (const check of preparing) {
    excludePreparing(check, tabId, 'NAVIGATION_INTERRUPTED');
  }
}

/**
 * Clears any stale cached non-connected outcome (such as pre-grant needs_gesture or error)
 * after a toolbar gesture without dropping an active in-flight check.
 */
export function clearNonConnectedResult(tabId: number): void {
  const existing = tabs.get(tabId);
  if (existing?.result && existing.result.state !== 'connected') {
    tabs.delete(tabId);
  }
}

async function resolveTab(target?: TabTarget): Promise<LookupResult> {
  const { tabId, windowId } = parseTarget(target);

  if (tabId !== undefined) {
    let tab: globalThis.Browser.tabs.Tab | undefined;
    try {
      tab = await browser.tabs.get(tabId);
    } catch {
      tab = undefined;
    }
    if (!tab || tab.id === undefined) {
      return {
        ok: false,
        status: {
          state: 'error',
          reasonCode: 'NO_ACTIVE_TAB',
          message: 'No active tab was found in the target window.',
        },
      };
    }
    if (windowId !== undefined && tab.windowId !== undefined && tab.windowId !== windowId) {
      return {
        ok: false,
        status: {
          state: 'error',
          tabId: tab.id,
          reasonCode: 'NO_ACTIVE_TAB',
          message:
            'The target tab belongs to a different browser window. Focus a tab in this window and retry.',
        },
      };
    }
    return { ok: true, tab };
  }

  if (windowId !== undefined) {
    let matches: globalThis.Browser.tabs.Tab[];
    try {
      matches = await browser.tabs.query({ active: true, windowId });
    } catch {
      matches = [];
    }
    const tab = matches[0];
    if (!tab || tab.id === undefined || (tab.windowId !== undefined && tab.windowId !== windowId)) {
      return {
        ok: false,
        status: {
          state: 'error',
          reasonCode: 'NO_ACTIVE_TAB',
          message:
            'No active tab was found in this Side Panel window. Focus a webpage tab and click Refresh Status.',
        },
      };
    }
    return { ok: true, tab };
  }

  const matches = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = matches[0];
  if (!tab || tab.id === undefined) {
    return {
      ok: false,
      status: {
        state: 'error',
        reasonCode: 'NO_ACTIVE_TAB',
        message: 'No active tab found.',
      },
    };
  }
  return { ok: true, tab };
}

function classifyScriptExecutionError(error: unknown, tabId: number): ConnectionStatus {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');

  if (
    /cannot access a (?:chrome|edge|chrome-extension|chrome-untrusted|devtools|file|view-source|about):|extensions gallery cannot be scripted|web store/i.test(
      rawMessage,
    )
  ) {
    return {
      state: 'restricted',
      tabId,
      reasonCode: 'RESTRICTED_URL',
      message: 'Browser security policy restricts extension access on this page.',
    };
  }

  if (/cannot access contents of|manifest must request permission|missing host permission/i.test(rawMessage)) {
    return {
      state: 'needs_gesture',
      tabId,
      message: 'Click the PAFA toolbar icon on this tab and retry.',
    };
  }

  if (/frame .* was removed|no tab with id|tab was closed|showing error page/i.test(rawMessage)) {
    return {
      state: 'error',
      tabId,
      reasonCode: 'NAVIGATION_INTERRUPTED',
      message: 'The connection check could not finish. Check the current page and retry.',
    };
  }

  return {
    state: 'error',
    tabId,
    reasonCode: 'INJECTION_FAILED',
    message: 'The browser could not complete the connection check. Check the current page and retry.',
  };
}

const snapshotSchema = z
  .object({
    url: z.string().max(2048),
    origin: z.string().max(512),
    title: z.string().max(250),
    readyState: z.enum(['loading', 'interactive', 'complete']),
    visibilityState: z.string().max(32),
  })
  .strict();

async function live(tabId: number, documentId: string, url: string): Promise<boolean> {
  const [reply] = await browser.scripting.executeScript({
    target: { tabId, documentIds: [documentId] },
    world: 'ISOLATED',
    func: () => location.href,
  });
  return reply?.frameId === 0 && reply.documentId === documentId && reply.result === url;
}

export async function computeTabStatus(target?: TabTarget): Promise<ConnectionStatus> {
  await assertProtectedStorageReady();
  const resolved = await resolveTab(target);
  if (!resolved.ok) {
    return resolved.status;
  }

  const tab = resolved.tab;
  const id = tab.id!;
  const owner = tabs.get(id);
  const saved = owner?.result;

  if (tab.url) {
    const policy = evaluateUrlScriptability(tab.url);
    if (!policy.scriptable) {
      await clearAuthorizedTab(id);
      if (tabs.get(id) === owner) {
        tabs.delete(id);
      }
      return {
        state: 'restricted',
        tabId: id,
        reasonCode: 'RESTRICTED_URL',
        message: policy.reason ?? 'Restricted page.',
      };
    }

    const hint = await getAuthorizedTab(id);
    if (hint && hint.origin !== policy.origin) {
      await clearAuthorizedTab(id);
    }

    if (saved?.state === 'connected') {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const valid =
          saved.report.url === tab.url &&
          (await Promise.race([
            live(id, saved.report.documentId, saved.report.url),
            new Promise<false>((resolve) => {
              timer = setTimeout(() => resolve(false), DEADLINE_MS);
            }),
          ]));
        if (valid && tabs.get(id) === owner) {
          return saved;
        }
      } catch {
        /* Replaced document has no injection target. */
      } finally {
        clearTimeout(timer);
      }
      if (tabs.get(id) === owner) {
        tabs.delete(id);
      }
    } else if (saved) {
      return saved;
    }

    return {
      state: 'idle',
      tabId: id,
      message: 'Click Check Connection to verify this page.',
    };
  }

  // !tab.url: never automatically inject; verify live report only if an explicit connected check already exists
  let hint = await getAuthorizedTab(id);
  if (saved?.state === 'connected') {
    if (!hint) {
      if (tabs.get(id) === owner) {
        tabs.delete(id);
      }
      return {
        state: 'needs_gesture',
        tabId: id,
        message: 'Click the PAFA toolbar icon on this tab and retry.',
      };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const valid = await Promise.race([
        live(id, saved.report.documentId, saved.report.url),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), DEADLINE_MS);
        }),
      ]);
      if (valid && tabs.get(id) === owner) {
        return saved;
      }
    } catch {
      /* Permission revoked or document replaced. */
    } finally {
      clearTimeout(timer);
    }
    await clearAuthorizedTab(id);
    hint = null;
    if (tabs.get(id) === owner) {
      tabs.delete(id);
    }
  } else if (saved) {
    return saved;
  }

  if (hint) {
    return {
      state: 'idle',
      tabId: id,
      message: 'Toolbar authorization recorded for this tab. Click Check Connection to verify access.',
    };
  }

  return {
    state: 'needs_gesture',
    tabId: id,
    message: 'Click the PAFA toolbar icon on this tab and retry.',
  };
}

export async function runConnectionCheck(
  target?: TabTarget,
  options?: { timeoutMs?: number },
): Promise<ConnectionStatus> {
  const parsedTarget = parseTarget(target);
  const deadline = Date.now() + (options?.timeoutMs ?? DEADLINE_MS);
  let interrupted: Interrupted | undefined;
  let reject!: (error: Interrupted) => void;
  let registeredTabId: number | undefined;
  const cancellation = new Promise<never>((_, rejectPromise) => {
    reject = rejectPromise;
  });

  const check: Check = {
    sequence: ++sequence,
    tabId: parsedTarget.tabId,
    excludedTabs: new Set(),
    cancel(reason) {
      interrupted ??= new Interrupted(reason);
      reject(interrupted);
    },
  };

  if (preparing.size >= MAX_CHECKS) {
    preparing.values().next().value?.cancel('OPERATION_SUPERSEDED');
  }
  preparing.add(check);
  const timer = setTimeout(
    () => check.cancel('CONTENT_SCRIPT_TIMEOUT'),
    Math.max(0, deadline - Date.now()),
  );

  function validate(): void {
    if (interrupted) throw interrupted;
    if (Date.now() >= deadline) throw new Interrupted('CONTENT_SCRIPT_TIMEOUT');
  }

  async function execute(): Promise<ConnectionStatus> {
    await assertProtectedStorageReady();
    validate();
    const resolved = await resolveTab(target);
    validate();
    preparing.delete(check);

    if (!resolved.ok) {
      return resolved.status;
    }

    const tab = resolved.tab;
    const id = tab.id!;
    if (check.excludedTabs.has(id)) {
      throw new Interrupted('NAVIGATION_INTERRUPTED');
    }
    check.excludedTabs.clear();

    for (const pending of preparing) {
      if (pending.sequence < check.sequence) {
        excludePreparing(pending, id, 'OPERATION_SUPERSEDED');
      }
    }

    const previous = tabs.get(id);
    if (previous && previous.sequence > check.sequence) {
      throw new Interrupted('OPERATION_SUPERSEDED');
    }
    previous?.cancel('OPERATION_SUPERSEDED');
    tabs.delete(id);

    if (tabs.size >= MAX_CHECKS) {
      const oldest = tabs.keys().next().value!;
      tabs.get(oldest)?.cancel('OPERATION_SUPERSEDED');
      tabs.delete(oldest);
    }
    check.tabId = id;
    registeredTabId = id;
    tabs.set(id, check);

    if (tab.url) {
      const policy = evaluateUrlScriptability(tab.url);
      if (!policy.scriptable) {
        await clearAuthorizedTab(id);
        validate();
        return {
          state: 'restricted',
          tabId: id,
          reasonCode: 'RESTRICTED_URL',
          message: policy.reason ?? 'Restricted page.',
        };
      }
    }

    let replies: Array<{ frameId?: number; documentId?: string; result?: unknown }>;
    try {
      replies = (await browser.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        world: 'ISOLATED',
        func: () => ({
          url: location.href,
          origin: location.origin,
          title: document.title.replace(/\s+/g, ' ').trim().slice(0, 250),
          readyState: document.readyState,
          visibilityState: document.visibilityState,
        }),
      })) as Array<{ frameId?: number; documentId?: string; result?: unknown }>;
    } catch (err) {
      validate();
      const failureStatus = classifyScriptExecutionError(err, id);
      if (failureStatus.state === 'needs_gesture' || failureStatus.state === 'restricted') {
        await clearAuthorizedTab(id).catch(() => undefined);
        validate();
      }
      return failureStatus;
    }

    validate();
    const reply = replies?.[0];
    const parsed = snapshotSchema.safeParse(reply?.result);
    if (reply?.frameId !== 0 || !reply.documentId || !parsed.success) {
      return {
        state: 'error',
        tabId: id,
        reasonCode: 'INJECTION_FAILED',
        message: 'The browser returned an invalid document report.',
      };
    }

    const snapshot = parsed.data;
    const livePolicy = evaluateUrlScriptability(snapshot.url);
    if (!livePolicy.scriptable || livePolicy.origin !== snapshot.origin) {
      await clearAuthorizedTab(id).catch(() => undefined);
      validate();
      return {
        state: 'restricted',
        tabId: id,
        reasonCode: 'RESTRICTED_URL',
        message: livePolicy.reason ?? 'Restricted page.',
      };
    }

    if (tab.url && (snapshot.url !== tab.url || snapshot.origin !== new URL(tab.url).origin)) {
      throw new Interrupted('NAVIGATION_INTERRUPTED');
    }

    const currentResolved = await resolveTab({ tabId: id, windowId: parsedTarget.windowId });
    validate();
    if (!currentResolved.ok) {
      throw new Interrupted('NAVIGATION_INTERRUPTED');
    }
    const current = currentResolved.tab;
    if (current.url && current.url !== snapshot.url) {
      throw new Interrupted('NAVIGATION_INTERRUPTED');
    }
    if (!(await live(id, reply.documentId, snapshot.url))) {
      throw new Interrupted('NAVIGATION_INTERRUPTED');
    }

    return ConnectionStatusSchema.parse({
      state: 'connected',
      tabId: id,
      report: {
        ...snapshot,
        documentId: reply.documentId,
        operationId: crypto.randomUUID(),
        checkedAt: new Date().toISOString(),
        roundTripVerified: true,
      },
    });
  }

  try {
    const result = await Promise.race([execute(), cancellation]);
    validate();
    if (registeredTabId !== undefined) {
      if (tabs.get(registeredTabId) !== check) {
        throw new Interrupted('OPERATION_SUPERSEDED');
      }
      check.result = result;
    }
    return result;
  } catch (error) {
    const cause = interrupted ?? error;
    if (!(cause instanceof Interrupted) && check.tabId === undefined) {
      throw cause;
    }
    const code = cause instanceof Interrupted ? cause.code : 'INJECTION_FAILED';
    const result: ConnectionStatus = {
      state: 'error',
      tabId: check.tabId,
      reasonCode: code,
      message:
        code === 'CONTENT_SCRIPT_TIMEOUT'
          ? 'Connection check timed out. Retry the check.'
          : 'The connection check could not finish. Check the current page and retry.',
    };
    if (registeredTabId !== undefined && tabs.get(registeredTabId) === check) {
      check.result = result;
    }
    return result;
  } finally {
    clearTimeout(timer);
    preparing.delete(check);
  }
}
