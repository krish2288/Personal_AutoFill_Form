import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button, Card, StatusPill, type Tone } from '../../components/ui/Primitives';
import { ServiceWorkerResponseSchema, type ConnectionStatus } from '../../shared/messages';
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
  useThemeMode();

  const [status, setStatus] = useState<ConnectionStatus>({
    state: 'idle',
    message: 'Loading active tab status…',
  });
  const [checking, setChecking] = useState(false);

  const fetchTabStatus = useCallback(async (): Promise<ConnectionStatus> => {
    try {
      const raw = await browser.runtime.sendMessage({ type: 'PAFA_GET_TAB_STATUS' });
      const parsed = ServiceWorkerResponseSchema.safeParse(raw);
      if (parsed.success && parsed.data.ok && parsed.data.status) {
        return parsed.data.status;
      }
      if (parsed.success && !parsed.data.ok) {
        return {
          state: 'error',
          reasonCode: parsed.data.code,
          message: parsed.data.message,
        };
      }
      return {
        state: 'error',
        reasonCode: 'INVALID_PAYLOAD',
        message: 'Unexpected response format from service worker.',
      };
    } catch (err) {
      return {
        state: 'error',
        reasonCode: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Unable to reach extension service worker.',
      };
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    const nextStatus = await fetchTabStatus();
    setStatus(nextStatus);
  }, [fetchTabStatus]);

  useEffect(() => {
    let active = true;
    void fetchTabStatus().then((nextStatus) => {
      if (active) {
        setStatus(nextStatus);
      }
    });

    const listener = (message: unknown): void => {
      if (
        message &&
        typeof message === 'object' &&
        'type' in message &&
        (message as { type?: unknown }).type === 'PAFA_TAB_CONTEXT_CHANGED'
      ) {
        void fetchTabStatus().then((nextStatus) => {
          if (active) {
            setStatus(nextStatus);
          }
        });
      }
    };

    browser.runtime.onMessage.addListener(listener);
    return () => {
      active = false;
      browser.runtime.onMessage.removeListener(listener);
    };
  }, [fetchTabStatus]);

  const handleCheckConnection = async (): Promise<void> => {
    setChecking(true);
    try {
      const raw = await browser.runtime.sendMessage({ type: 'PAFA_CHECK_TAB_CONNECTION' });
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
    } catch (err) {
      setStatus({
        state: 'error',
        reasonCode: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Connection check failed.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleOpenDashboard = async (): Promise<void> => {
    await browser.runtime.sendMessage({ type: 'PAFA_OPEN_DASHBOARD', route: 'overview' });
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
