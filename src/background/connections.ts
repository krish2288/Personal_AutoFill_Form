import { browser } from 'wxt/browser';
import { z } from 'zod';
import { ConnectionStatusSchema, type ConnectionStatus } from '../shared/messages';
import { evaluateUrlScriptability } from '../shared/permissions';
import { assertProtectedStorageReady } from '../shared/storage';

const MAX_CHECKS = 64;
const DEADLINE_MS = 5000;
type Reason = 'OPERATION_SUPERSEDED' | 'CONTENT_SCRIPT_TIMEOUT' | 'NAVIGATION_INTERRUPTED';
class Interrupted extends Error {
  constructor(readonly code: Reason) { super(code); }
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

function excludePreparing(check: Check, id: number, reason: Reason) {
  if (check.tabId === id) check.cancel(reason);
  else if (check.tabId === undefined) {
    check.excludedTabs.add(id);
    if (check.excludedTabs.size >= MAX_CHECKS) check.cancel(reason);
  }
}

export function invalidateTab(tabId: number): void {
  tabs.get(tabId)?.cancel('NAVIGATION_INTERRUPTED');
  tabs.delete(tabId);
  for (const check of preparing) {
    excludePreparing(check, tabId, 'NAVIGATION_INTERRUPTED');
  }
}

function lookup(id?: number) {
  if (id !== undefined) return browser.tabs.get(id);
  return browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab);
}

function baseStatus(tab?: { id?: number; url?: string }): ConnectionStatus {
  if (tab?.id === undefined) return { state: 'error', reasonCode: 'NO_ACTIVE_TAB', message: 'No active tab found.' };
  if (!tab.url) return { state: 'needs_gesture', tabId: tab.id, message: 'Click the PAFA toolbar icon on this tab and retry.' };
  const policy = evaluateUrlScriptability(tab.url);
  if (!policy.scriptable) return { state: 'restricted', tabId: tab.id, reasonCode: 'RESTRICTED_URL', message: policy.reason ?? 'Restricted page.' };
  return { state: 'idle', tabId: tab.id, message: 'Click Check Connection to verify this page.' };
}

const snapshotSchema = z.object({
  url: z.string().max(2048), origin: z.string().max(512), title: z.string().max(250),
  readyState: z.enum(['loading', 'interactive', 'complete']), visibilityState: z.string().max(32),
}).strict();

async function live(tabId: number, documentId: string, url: string): Promise<boolean> {
  const [reply] = await browser.scripting.executeScript({
    target: { tabId, documentIds: [documentId] }, world: 'ISOLATED',
    func: () => location.href,
  });
  return reply?.frameId === 0 && reply.documentId === documentId && reply.result === url;
}

export async function computeTabStatus(targetTabId?: number): Promise<ConnectionStatus> {
  const tab = await lookup(targetTabId);
  const fallback = baseStatus(tab);
  if (tab?.id === undefined || fallback.state !== 'idle') return fallback;
  const id = tab.id;
  const owner = tabs.get(id);
  const saved = owner?.result;
  if (saved?.state !== 'connected') return saved ?? fallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const valid = saved.report.url === tab.url && await Promise.race([
      live(id, saved.report.documentId, saved.report.url),
      new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), DEADLINE_MS); }),
    ]);
    if (valid && tabs.get(id) === owner) return saved;
  } catch { /* A replaced document has no injection target. */ }
  finally { clearTimeout(timer); }
  if (tabs.get(id) === owner) tabs.delete(id);
  return fallback;
}

export async function runConnectionCheck(targetTabId?: number, options?: { timeoutMs?: number }): Promise<ConnectionStatus> {
  const deadline = Date.now() + (options?.timeoutMs ?? DEADLINE_MS);
  let interrupted: Interrupted | undefined;
  let reject!: (error: Interrupted) => void;
  const cancellation = new Promise<never>((_, rejectPromise) => { reject = rejectPromise; });
  const check: Check = {
    sequence: ++sequence, tabId: targetTabId, excludedTabs: new Set(),
    cancel(reason) {
      interrupted ??= new Interrupted(reason);
      reject(interrupted);
    },
  };
  if (preparing.size >= MAX_CHECKS) preparing.values().next().value?.cancel('OPERATION_SUPERSEDED');
  preparing.add(check);
  const timer = setTimeout(() => check.cancel('CONTENT_SCRIPT_TIMEOUT'), Math.max(0, deadline - Date.now()));
  function validate() {
    if (interrupted) throw interrupted;
    if (Date.now() >= deadline) throw new Interrupted('CONTENT_SCRIPT_TIMEOUT');
  }
  async function execute(): Promise<ConnectionStatus> {
    await assertProtectedStorageReady();
    validate();
    const tab = await lookup(targetTabId);
    validate();
    preparing.delete(check);
    const initial = baseStatus(tab);
    if (tab?.id === undefined) return initial;
    const id = tab.id;
    if (check.excludedTabs.has(id)) throw new Interrupted('NAVIGATION_INTERRUPTED');
    check.excludedTabs.clear();
    for (const pending of preparing) {
      if (pending.sequence < check.sequence) excludePreparing(pending, id, 'OPERATION_SUPERSEDED');
    }
    const previous = tabs.get(id);
    if (previous && previous.sequence > check.sequence) throw new Interrupted('OPERATION_SUPERSEDED');
    previous?.cancel('OPERATION_SUPERSEDED');
    tabs.delete(id);
    if (tabs.size >= MAX_CHECKS) {
      const oldest = tabs.keys().next().value!;
      tabs.get(oldest)?.cancel('OPERATION_SUPERSEDED');
      tabs.delete(oldest);
    }
    check.tabId = id;
    tabs.set(id, check);
    if (initial.state !== 'idle') return initial;
    const [reply] = await browser.scripting.executeScript({
      target: { tabId: id, frameIds: [0] }, world: 'ISOLATED',
      func: () => ({
        url: location.href, origin: location.origin, title: document.title.replace(/\s+/g, ' ').trim().slice(0, 250),
        readyState: document.readyState, visibilityState: document.visibilityState,
      }),
    });
    validate();
    const parsed = snapshotSchema.safeParse(reply?.result);
    if (reply?.frameId !== 0 || !reply.documentId || !parsed.success) {
      return { state: 'error', tabId: id, reasonCode: 'INJECTION_FAILED', message: 'The browser returned an invalid document report.' };
    }
    const snapshot = parsed.data;
    if (snapshot.url !== tab.url || snapshot.origin !== new URL(tab.url!).origin) throw new Interrupted('NAVIGATION_INTERRUPTED');
    const current = await lookup(id);
    validate();
    if (current?.url !== snapshot.url || !await live(id, reply.documentId, snapshot.url)) throw new Interrupted('NAVIGATION_INTERRUPTED');
    return ConnectionStatusSchema.parse({ state: 'connected', tabId: id, report: {
      ...snapshot, documentId: reply.documentId, operationId: crypto.randomUUID(),
      checkedAt: new Date().toISOString(), roundTripVerified: true,
    } });
  }
  try {
    const result = await Promise.race([execute(), cancellation]);
    validate();
    if (check.tabId !== undefined) {
      if (tabs.get(check.tabId) !== check) throw new Interrupted('OPERATION_SUPERSEDED');
      check.result = result;
    }
    return result;
  } catch (error) {
    const cause = interrupted ?? error;
    if (!(cause instanceof Interrupted) && check.tabId === undefined) throw cause;
    const code = cause instanceof Interrupted ? cause.code : 'INJECTION_FAILED';
    const result: ConnectionStatus = { state: 'error', tabId: check.tabId, reasonCode: code,
      message: code === 'CONTENT_SCRIPT_TIMEOUT' ? 'Connection check timed out. Retry the check.' :
        'The connection check could not finish. Check the current page and retry.' };
    if (check.tabId !== undefined && tabs.get(check.tabId) === check) check.result = result;
    return result;
  } finally {
    clearTimeout(timer);
    preparing.delete(check);
  }
}
