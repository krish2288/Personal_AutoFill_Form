import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button, Card, StatusPill, type Tone } from '../../components/ui/Primitives';
import {
  ServiceWorkerResponseSchema,
  type ConnectionStatus,
  type LaunchDiagnostic,
} from '../../shared/messages';
import {
  SESSION_AUTH_CHANGED_KEY,
  SESSION_CONNECTION_CHANGED_KEY,
  type SessionChangeSignal,
} from '../../shared/storage';
import { useThemeMode } from '../../shared/theme';

function getToneAndLabel(status: ConnectionStatus): { tone: Tone; label: string } {
  switch (status.state) {
    case 'connected':
      return { tone: 'success', label: 'Connected' };
    case 'restricted':
      return { tone: 'warning', label: 'Restricted Page' };
    case 'needs_gesture':
      return { tone: 'warning', label: 'Authorization Required' };
    case 'error':
      return { tone: 'error', label: 'Connection Error' };
    default:
      return { tone: 'neutral', label: 'Ready' };
  }
}

export function App() {
  const { themeError } = useThemeMode();

  const [status, setStatus] = useState<ConnectionStatus>({
    state: 'idle',
    message: 'Loading active tab status…',
  });
  const [launchDiagnostic, setLaunchDiagnostic] = useState<LaunchDiagnostic | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const checkOwner = useRef(0);
  const requestSeqRef = useRef(0);
  const windowIdRef = useRef<number | null>(null);
  const activeTabIdRef = useRef<number | null>(null);

  const resolveOwningWindowId = useCallback(async (): Promise<number | null> => {
    try {
      const currentWindow = await browser.windows.getCurrent();
      if (typeof currentWindow?.id === 'number' && Number.isInteger(currentWindow.id) && currentWindow.id >= 0) {
        windowIdRef.current = currentWindow.id;
        return currentWindow.id;
      }
    } catch {
      // Fall through to fail-closed error status below.
    }
    return null;
  }, []);

  const fetchTabStatus = useCallback(async (): Promise<{
    seq: number;
    status: ConnectionStatus;
    launchDiagnostic?: LaunchDiagnostic | null;
  }> => {
    const seq = ++requestSeqRef.current;
    const windowId = await resolveOwningWindowId();
    if (windowId === null) {
      return {
        seq,
        status: {
          state: 'error',
          reasonCode: 'NO_ACTIVE_TAB',
          message:
            'Unable to determine the Side Panel browser window. Focus a standard browser window and click Refresh Status.',
        },
      };
    }

    try {
      const raw = await browser.runtime.sendMessage({
        type: 'PAFA_GET_TAB_STATUS',
        windowId,
      });
      const parsed = ServiceWorkerResponseSchema.safeParse(raw);
      if (parsed.success && parsed.data.ok && parsed.data.status) {
        return {
          seq,
          status: parsed.data.status,
          launchDiagnostic: parsed.data.launchDiagnostic,
        };
      }
      if (parsed.success && !parsed.data.ok) {
        return {
          seq,
          status: {
            state: 'error',
            reasonCode: parsed.data.code,
            message: parsed.data.message,
          },
        };
      }
      return {
        seq,
        status: {
          state: 'error',
          reasonCode: 'INVALID_PAYLOAD',
          message: 'Unexpected response format from service worker.',
        },
      };
    } catch {
      return {
        seq,
        status: {
          state: 'error',
          reasonCode: 'INTERNAL_ERROR',
          message: 'Unable to reach extension service worker.',
        },
      };
    }
  }, [resolveOwningWindowId]);

  const applyFetchedStatus = useCallback(
    (result: { seq: number; status: ConnectionStatus; launchDiagnostic?: LaunchDiagnostic | null }) => {
      if (result.seq !== requestSeqRef.current) {
        return;
      }
      activeTabIdRef.current = typeof result.status.tabId === 'number' ? result.status.tabId : null;
      setStatus(result.status);
      if (result.launchDiagnostic !== undefined) {
        setLaunchDiagnostic(result.launchDiagnostic);
      }
    },
    [],
  );

  const refreshStatus = useCallback(async () => {
    const result = await fetchTabStatus();
    applyFetchedStatus(result);
  }, [applyFetchedStatus, fetchTabStatus]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void fetchTabStatus().then((result) => {
        if (active) {
          applyFetchedStatus(result);
        }
      });
    };

    refresh();

    const onTabActivated = (activeInfo: { tabId: number; windowId: number }) => {
      if (windowIdRef.current !== null && activeInfo.windowId !== windowIdRef.current) {
        return;
      }
      activeTabIdRef.current = activeInfo.tabId;
      ++checkOwner.current;
      setChecking(false);
      refresh();
    };

    const onTabRemoved = (
      tabId: number,
      removeInfo: { windowId: number; isWindowClosing: boolean },
    ) => {
      if (windowIdRef.current !== null && removeInfo?.windowId !== windowIdRef.current) {
        return;
      }
      if (activeTabIdRef.current !== null && tabId !== activeTabIdRef.current) {
        return;
      }
      activeTabIdRef.current = null;
      ++checkOwner.current;
      setChecking(false);
      refresh();
    };

    const onTabUpdated = (
      tabId: number,
      change: { status?: string; url?: string },
      tab?: { windowId?: number; active?: boolean },
    ) => {
      if (
        typeof tab?.windowId === 'number' &&
        windowIdRef.current !== null &&
        tab.windowId !== windowIdRef.current
      ) {
        return;
      }
      if (
        (tab?.active === false || activeTabIdRef.current !== null) &&
        activeTabIdRef.current !== tabId
      ) {
        return;
      }
      if (change.status === 'loading' || Boolean(change.url)) {
        ++checkOwner.current;
        setChecking(false);
        refresh();
      }
    };

    const signalMatchesWindow = (rawSignal: unknown): boolean => {
      if (!rawSignal || typeof rawSignal !== 'object') {
        return true;
      }
      const signal = rawSignal as Partial<SessionChangeSignal>;
      if (
        typeof signal.windowId === 'number' &&
        windowIdRef.current !== null &&
        signal.windowId !== windowIdRef.current
      ) {
        return false;
      }
      return true;
    };

    const onStorage = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'session') {
        return;
      }
      if (SESSION_AUTH_CHANGED_KEY in changes) {
        if (!signalMatchesWindow(changes[SESSION_AUTH_CHANGED_KEY]?.newValue)) {
          return;
        }
        ++checkOwner.current;
        setChecking(false);
        refresh();
        return;
      }
      if (SESSION_CONNECTION_CHANGED_KEY in changes) {
        if (!signalMatchesWindow(changes[SESSION_CONNECTION_CHANGED_KEY]?.newValue)) {
          return;
        }
        refresh();
        return;
      }
      if ('pafa_session_launch_diagnostic' in changes) {
        refresh();
      }
    };

    browser.tabs.onActivated.addListener(onTabActivated);
    browser.tabs.onRemoved.addListener(onTabRemoved);
    browser.tabs.onUpdated.addListener(onTabUpdated);
    browser.storage.onChanged.addListener(onStorage);
    return () => {
      active = false;
      checkOwner.current = checkOwner.current + 1;
      requestSeqRef.current = requestSeqRef.current + 1;
      browser.tabs.onActivated.removeListener(onTabActivated);
      browser.tabs.onRemoved.removeListener(onTabRemoved);
      browser.tabs.onUpdated.removeListener(onTabUpdated);
      browser.storage.onChanged.removeListener(onStorage);
    };
  }, [applyFetchedStatus, fetchTabStatus]);

  const handleCheckConnection = async (): Promise<void> => {
    const seq = ++requestSeqRef.current;
    const owner = ++checkOwner.current;
    setChecking(true);
    try {
      const windowId = await resolveOwningWindowId();
      if (windowId === null) {
        if (seq === requestSeqRef.current) {
          setStatus({
            state: 'error',
            reasonCode: 'NO_ACTIVE_TAB',
            message:
              'Unable to determine the Side Panel browser window. Focus a standard browser window and click Refresh Status.',
          });
        }
        return;
      }

      const raw = await browser.runtime.sendMessage({
        type: 'PAFA_CHECK_TAB_CONNECTION',
        windowId,
      });
      if (seq !== requestSeqRef.current) {
        return;
      }
      const parsed = ServiceWorkerResponseSchema.safeParse(raw);
      if (parsed.success && parsed.data.ok && parsed.data.status) {
        activeTabIdRef.current =
          typeof parsed.data.status.tabId === 'number' ? parsed.data.status.tabId : null;
        setStatus(parsed.data.status);
      } else if (parsed.success && !parsed.data.ok) {
        setStatus({
          state: 'error',
          reasonCode: parsed.data.code,
          message: parsed.data.message,
        });
      } else {
        setStatus({
          state: 'error',
          reasonCode: 'INVALID_PAYLOAD',
          message: 'Received unexpected response format from service worker.',
        });
      }
    } catch {
      if (seq !== requestSeqRef.current) {
        return;
      }
      setStatus({
        state: 'error',
        reasonCode: 'INTERNAL_ERROR',
        message: 'Connection check failed.',
      });
    } finally {
      if (owner === checkOwner.current) {
        setChecking(false);
      }
    }
  };

  const handleOpenDashboard = async (): Promise<void> => {
    setDashboardError(null);
    try {
      const raw = await browser.runtime.sendMessage({
        type: 'PAFA_OPEN_DASHBOARD',
        route: 'overview',
      });
      const parsed = ServiceWorkerResponseSchema.safeParse(raw);
      if (!parsed.success) {
        setDashboardError(
          'Dashboard launch returned an unexpected response. Try opening the Dashboard from the extension page or reloading the extension.',
        );
        return;
      }
      if (!parsed.data.ok) {
        setDashboardError(
          parsed.data.recoveryHint
            ? `${parsed.data.message} ${parsed.data.recoveryHint}`
            : `${parsed.data.message} Try opening a standard browser window and clicking Dashboard again.`,
        );
      }
    } catch {
      const detail = 'Service worker could not be reached.';
      setDashboardError(
        `Could not open PAFA Dashboard (${detail}). Reload the extension if the background worker was interrupted.`,
      );
    }
  };

  const handleDismissLaunchDiagnostic = async (): Promise<void> => {
    setLaunchDiagnostic(null);
    try {
      await browser.runtime.sendMessage({ type: 'PAFA_DISMISS_LAUNCH_DIAGNOSTIC' });
    } catch {
      // Non-fatal: already dismissed in local view
    }
  };

  const { tone, label } = getToneAndLabel(status);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--pafa-bg-canvas)] text-[var(--pafa-text-primary)]">
      <header className="flex items-center justify-between border-b border-[var(--pafa-border)] bg-[var(--pafa-bg-surface)] px-4 py-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight">PAFA</h1>
          <p className="text-xs text-[var(--pafa-text-secondary)]">
            Personal Auto Fill Assistance · Phase 1
          </p>
        </div>
        <Button variant="secondary" onClick={handleOpenDashboard}>
          Dashboard
        </Button>
      </header>

      <main className="flex flex-1 flex-col gap-4 p-4">
        {dashboardError && (
          <Card>
            <div role="alert" className="text-xs text-[var(--pafa-error-fg)]">
              <p className="font-semibold">Dashboard Launch Error</p>
              <p className="mt-1">{dashboardError}</p>
            </div>
          </Card>
        )}

        {launchDiagnostic && (
          <Card>
            <div role="alert" className="space-y-2 text-xs text-[var(--pafa-error-fg)]">
              <p className="font-semibold">Previous Side Panel Launch Issue</p>
              <p>{launchDiagnostic.message}</p>
              <p className="text-[var(--pafa-text-secondary)]">{launchDiagnostic.recoveryHint}</p>
              <Button variant="ghost" onClick={handleDismissLaunchDiagnostic}>
                Dismiss Notice
              </Button>
            </div>
          </Card>
        )}

        {themeError && (
          <Card>
            <p role="alert" className="text-xs text-[var(--pafa-error-fg)]">
              {themeError}
            </p>
          </Card>
        )}

        <Card>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Webpage Connection</h2>
            <StatusPill tone={tone} label={label} />
          </div>

          <div className="mt-3 text-sm text-[var(--pafa-text-secondary)]" aria-live="polite">
            {status.state === 'connected' ? (
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="font-medium text-[var(--pafa-text-primary)]">Origin</dt>
                  <dd className="truncate font-mono">{status.report.origin}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="font-medium text-[var(--pafa-text-primary)]">Page Title</dt>
                  <dd className="truncate">{status.report.title}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="font-medium text-[var(--pafa-text-primary)]">Document State</dt>
                  <dd>{status.report.readyState}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="font-medium text-[var(--pafa-text-primary)]">Handshake</dt>
                  <dd>{status.report.roundTripVerified ? 'Verified round-trip' : 'Unverified'}</dd>
                </div>
              </dl>
            ) : (
              <p>{status.message}</p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={handleCheckConnection} disabled={checking}>
              {checking ? 'Checking…' : 'Check Connection'}
            </Button>
            <Button variant="ghost" onClick={refreshStatus} disabled={checking}>
              Refresh Status
            </Button>
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold">Phase 1 Scope &amp; Safety</h2>
          <p className="mt-1.5 text-xs text-[var(--pafa-text-secondary)]">
            PAFA currently runs with minimal permissions (<code>activeTab</code>,{' '}
            <code>scripting</code>, <code>storage</code>, <code>sidePanel</code>) and stores no
            personal user data.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-[var(--pafa-text-secondary)]">
            <li>• Encrypted Vault &amp; Profiles: Scheduled for Phase 2</li>
            <li>• Résumé Import (PDF / DOCX): Scheduled for Phase 2</li>
            <li>• Form Detection Engine: Scheduled for Phase 3</li>
            <li>• Intelligent Matching &amp; Filling: Scheduled for Phases 4–5</li>
          </ul>
        </Card>
      </main>
    </div>
  );
}
