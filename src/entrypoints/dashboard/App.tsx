import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button, Card, StatusPill } from '../../components/ui/Primitives';
import {
  ServiceWorkerResponseSchema,
  type DashboardRoute,
  type PrivacySnapshot,
  type ThemeMode,
} from '../../shared/messages';
import { useThemeMode } from '../../shared/theme';

const NAV_ITEMS: ReadonlyArray<{ id: DashboardRoute; label: string; phaseBadge?: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'profiles', label: 'Profiles', phaseBadge: 'Phase 2' },
  { id: 'resume', label: 'Résumé Management', phaseBadge: 'Phase 2' },
  { id: 'answer-bank', label: 'Answer Bank', phaseBadge: 'Phase 2' },
  { id: 'history', label: 'History', phaseBadge: 'Phase 5' },
  { id: 'settings', label: 'Settings' },
  { id: 'privacy', label: 'Privacy & Security' },
];

function parseInitialRoute(): DashboardRoute {
  const hash = window.location.hash.replace(/^#/, '');
  const match = NAV_ITEMS.find((item) => item.id === hash);
  return match ? match.id : 'overview';
}

export function App() {
  const { theme, updateTheme, themeError } = useThemeMode();
  const [route, setRoute] = useState<DashboardRoute>(parseInitialRoute);
  const [privacy, setPrivacy] = useState<PrivacySnapshot | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);

  useEffect(() => {
    const expectedHash = `#${route}`;
    if (window.location.hash !== expectedHash) {
      window.history.replaceState(null, '', expectedHash);
    }
  }, [route]);

  useEffect(() => {
    const onHashChange = (): void => {
      setRoute(parseInitialRoute());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    let active = true;
    void browser.runtime
      .sendMessage({ type: 'PAFA_GET_PRIVACY_SNAPSHOT' })
      .then((raw) => {
        if (!active) return;
        const parsed = ServiceWorkerResponseSchema.safeParse(raw);
        if (parsed.success && parsed.data.ok && parsed.data.privacy) {
          setPrivacy(parsed.data.privacy);
          setPrivacyError(null);
        } else if (parsed.success && !parsed.data.ok) {
          setPrivacyError(parsed.data.message);
        }
      })
      .catch((err) => {
        if (!active) return;
        setPrivacyError(err instanceof Error ? err.message : 'Unable to load privacy snapshot.');
      });
    return () => {
      active = false;
    };
  }, []);

  const selectRoute = (next: DashboardRoute): void => {
    setRoute(next);
  };

  return (
    <div className="min-h-screen bg-[var(--pafa-bg-canvas)] text-[var(--pafa-text-primary)]">
      <a
        href="#main-content"
        className="visually-hidden fixed left-3 top-3 z-50 rounded-md bg-[var(--pafa-accent)] px-3 py-2 text-sm font-medium text-[var(--pafa-accent-fg)]"
      >
        Skip to main content
      </a>

      <div className="mx-auto flex max-w-6xl flex-col gap-6 p-4 md:flex-row md:p-6">
        <aside className="w-full shrink-0 md:w-64">
          <div className="rounded-xl border border-[var(--pafa-border)] bg-[var(--pafa-bg-surface)] p-4">
            <div className="mb-4 border-b border-[var(--pafa-border)] pb-3">
              <p className="text-base font-semibold">PAFA</p>
              <p className="text-xs text-[var(--pafa-text-secondary)]">
                Personal Auto Fill Assistance
              </p>
            </div>
            <nav aria-label="Dashboard sections">
              <ul className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const active = route === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => selectRoute(item.id)}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-9 w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium ${
                          active
                            ? 'bg-[var(--pafa-accent)] text-[var(--pafa-accent-fg)]'
                            : 'text-[var(--pafa-text-primary)] hover:bg-[var(--pafa-bg-subtle)]'
                        }`}
                      >
                        <span>{item.label}</span>
                        {item.phaseBadge && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              active
                                ? 'bg-white/20 text-current'
                                : 'bg-[var(--pafa-bg-subtle)] text-[var(--pafa-text-secondary)]'
                            }`}
                          >
                            {item.phaseBadge}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        </aside>

        <main id="main-content" tabIndex={-1} className="flex-1 space-y-4">
          {route === 'overview' && (
            <>
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h1 className="text-xl font-semibold">PAFA Foundation Overview</h1>
                  <StatusPill tone="success" label="Phase 1 Active" />
                </div>
                <p className="mt-2 text-sm text-[var(--pafa-text-secondary)]">
                  PAFA is running in Phase 1 foundation mode: Manifest V3 Service Worker, validated
                  message bus, on-demand <code>activeTab</code> connectivity check, and accessible
                  extension UI shell.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => selectRoute('privacy')}>
                    Inspect Permissions &amp; Security
                  </Button>
                  <Button variant="secondary" onClick={() => selectRoute('settings')}>
                    Configure Theme
                  </Button>
                </div>
              </Card>

              <Card>
                <h2 className="text-base font-semibold">How to Verify Webpage Connectivity</h2>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-[var(--pafa-text-secondary)]">
                  <li>Open any standard <code>http://</code> or <code>https://</code> webpage.</li>
                  <li>
                    Click the <strong>PAFA</strong> toolbar icon to grant temporary{' '}
                    <code>activeTab</code> access and open the Side Panel.
                  </li>
                  <li>
                    Click <strong>Check Connection</strong> in the Side Panel to run a real
                    script-injection and nonce-verified message round-trip.
                  </li>
                </ol>
              </Card>
            </>
          )}

          {route === 'profiles' && (
            <UnavailableSectionCard
              title="Profiles"
              scheduledPhase="Phase 2"
              description="Multi-profile local management (personal, academic, professional, and custom user-defined categories) will be implemented in Phase 2 inside the passphrase-encrypted vault."
            />
          )}

          {route === 'resume' && (
            <UnavailableSectionCard
              title="Résumé Management"
              scheduledPhase="Phase 2"
              description="Local offline PDF (PDF.js) and DOCX (Mammoth.js) résumé parsing with mandatory Unverified Draft staging review will be implemented in Phase 2."
            />
          )}

          {route === 'answer-bank' && (
            <UnavailableSectionCard
              title="Answer Bank"
              scheduledPhase="Phase 2"
              description="Reusable Q&A entries, answer variants, question aliases, semantic tags, and user-defined matching rules will be implemented in Phase 2."
            />
          )}

          {route === 'history' && (
            <UnavailableSectionCard
              title="Fill History & Audit Log"
              scheduledPhase="Phase 5"
              description="Local fill verification logs, undo snapshots, and correction approval history will be implemented alongside form filling in Phase 5."
            />
          )}

          {route === 'settings' && (
            <Card>
              <h1 className="text-xl font-semibold">Settings</h1>
              <div className="mt-4 space-y-4">
                <div>
                  <h2 className="text-sm font-semibold">Appearance Theme</h2>
                  <p className="mt-1 text-xs text-[var(--pafa-text-secondary)]">
                    Follows system appearance by default or pins Light / Dark across extension
                    pages.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Theme mode">
                    {(['system', 'light', 'dark'] as const satisfies readonly ThemeMode[]).map(
                      (mode) => (
                        <Button
                          key={mode}
                          variant={theme === mode ? 'primary' : 'secondary'}
                          aria-pressed={theme === mode}
                          onClick={() => void updateTheme(mode)}
                        >
                          {mode === 'system'
                            ? 'System Default'
                            : mode === 'light'
                              ? 'Light'
                              : 'Dark'}
                        </Button>
                      ),
                    )}
                  </div>
                  {themeError && (
                    <p className="mt-2 text-xs text-[var(--pafa-error-fg)]" role="alert">
                      {themeError}
                    </p>
                  )}
                </div>

                <div className="border-t border-[var(--pafa-border)] pt-4">
                  <h2 className="text-sm font-semibold">Browser Baseline</h2>
                  <p className="mt-1 text-xs text-[var(--pafa-text-secondary)]">
                    Declared <code>minimum_chrome_version</code>: <strong>120</strong> (Manifest
                    V3).
                  </p>
                </div>
              </div>
            </Card>
          )}

          {route === 'privacy' && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-semibold">Privacy &amp; Security</h1>
                <StatusPill tone="success" label="Zero Telemetry · Local-First" />
              </div>

              {privacyError && (
                <p className="mt-3 text-sm text-[var(--pafa-error-fg)]" role="alert">
                  {privacyError}
                </p>
              )}

              <dl className="mt-4 space-y-3 text-sm">
                <div className="rounded-lg border border-[var(--pafa-border)] bg-[var(--pafa-bg-subtle)] p-3">
                  <dt className="font-medium">Granted Manifest Permissions</dt>
                  <dd className="mt-1 font-mono text-xs text-[var(--pafa-text-secondary)]">
                    {privacy ? privacy.permissions.join(', ') || 'None' : 'Loading…'}
                  </dd>
                </div>

                <div className="rounded-lg border border-[var(--pafa-border)] bg-[var(--pafa-bg-subtle)] p-3">
                  <dt className="font-medium">Granted Host Origins</dt>
                  <dd className="mt-1 font-mono text-xs text-[var(--pafa-text-secondary)]">
                    {privacy
                      ? privacy.origins.length > 0
                        ? privacy.origins.join(', ')
                        : 'None (on-demand activeTab only)'
                      : 'Loading…'}
                  </dd>
                </div>

                <div className="rounded-lg border border-[var(--pafa-border)] bg-[var(--pafa-bg-subtle)] p-3">
                  <dt className="font-medium">Storage Context Isolation</dt>
                  <dd className="mt-1 text-xs text-[var(--pafa-text-secondary)]">
                    {privacy
                      ? privacy.storageAccessLevelEnforced
                        ? 'Enforced: TRUSTED_CONTEXTS (content scripts cannot read extension storage)'
                        : `Blocked (${privacy.storageIsolation.state}): ${privacy.storageIsolation.reason ?? 'Required TRUSTED_CONTEXTS isolation could not be enforced.'}`
                      : 'Loading…'}
                  </dd>
                </div>

                <div className="rounded-lg border border-[var(--pafa-border)] bg-[var(--pafa-bg-subtle)] p-3">
                  <dt className="font-medium">Encrypted Vault (Passphrase Mode Default)</dt>
                  <dd className="mt-1 text-xs text-[var(--pafa-text-secondary)]">
                    Not yet implemented — scheduled for Phase 2 (AES-256-GCM + PBKDF2-SHA256 in
                    extension IndexedDB; Phase 1 stores zero personal data).
                  </dd>
                </div>
              </dl>
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}

function UnavailableSectionCard({
  title,
  scheduledPhase,
  description,
}: {
  title: string;
  scheduledPhase: string;
  description: string;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{title}</h1>
        <StatusPill tone="warning" label={`Not Yet Implemented · ${scheduledPhase}`} />
      </div>
      <p className="mt-3 text-sm text-[var(--pafa-text-secondary)]">{description}</p>
      <p className="mt-2 text-xs text-[var(--pafa-text-secondary)]">
        Per Phase 1 verification policy, no placeholder controls or synthetic sample records are
        enabled here until the underlying storage and security layers are built.
      </p>
    </Card>
  );
}
