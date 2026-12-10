import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button, Card, StatusPill, type Tone } from '../../components/ui/Primitives';
import {
  ServiceWorkerResponseSchema,
  type ConnectionStatus,
  type LaunchDiagnostic,
} from '../../shared/messages';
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

  const fetchTabStatus = useCallback(async (): Promise<{
    seq: number;
    status: ConnectionStatus;
    launchDiagnostic?: LaunchDiagnostic | null;
  }> => {
    const seq = ++requestSeqRef.current;
    try {
      const raw = await browser.runtime.sendMessage({ type: 'PAFA_GET_TAB_STATUS' });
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
  }, []);

  const refreshStatus = useCallback(async () => {
    const result = await fetchTabStatus();
    if (result.seq === requestSeqRef.current) {
      setStatus(result.status);
      if (result.launchDiagnostic !== undefined) {
        setLaunchDiagnostic(result.launchDiagnostic);
      }
    }
  }, [fetchTabStatus]);

  useEffect(() => {
    let active = true;
    void fetchTabStatus().then((result) => {
      if (active && result.seq === requestSeqRef.current) {
        setStatus(result.status);
        if (result.launchDiagnostic !== undefined) {
          setLaunchDiagnostic(result.launchDiagnostic);
        }
      }
    });

    const refresh = () => {
      void fetchTabStatus().then((result) => {
        if (active && result.seq === requestSeqRef.current) {
          setStatus(result.status);
          if (result.launchDiagnostic !== undefined) setLaunchDiagnostic(result.launchDiagnostic);
        }
      });
    };
    const onTabChange = () => {
      ++checkOwner.current;
      setChecking(false);
      refresh();
    };
    const onUpdate = (_id: number, change: { status?: string; url?: string }) => {
      if (change.status === 'loading' || change.url) onTabChange();
    };
    const onStorage = (changes: Record<string, unknown>, area: string) => {
      if (area === 'session' && ('pafa_connection_changed' in changes || 'pafa_session_launch_diagnostic' in changes)) refresh();
    };
    browser.tabs.onActivated.addListener(onTabChange);
    browser.tabs.onRemoved.addListener(onTabChange);
    browser.tabs.onUpdated.addListener(onUpdate);
    browser.storage.onChanged.addListener(onStorage);
    return () => {
      active = false;
      checkOwner.current = checkOwner.current + 1;
      requestSeqRef.current = requestSeqRef.current + 1;
      browser.tabs.onActivated.removeListener(onTabChange);
      browser.tabs.onRemoved.removeListener(onTabChange);
      browser.tabs.onUpdated.removeListener(onUpdate);
      browser.storage.onChanged.removeListener(onStorage);
    };
  }, [fetchTabStatus]);

  const handleCheckConnection = async (): Promise<void> => {
    const seq = ++requestSeqRef.current;
    const owner = ++checkOwner.current;
    setChecking(true);
    try {
      const raw = await browser.runtime.sendMessage({ type: 'PAFA_CHECK_TAB_CONNECTION' });
      if (seq !== requestSeqRef.current) {
        return;
      }
      const parsed = ServiceWorkerResponseSchema.safeParse(raw);
      if (parsed.success && parsed.data.ok && parsed.data.status) {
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
