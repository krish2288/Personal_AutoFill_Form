import http from 'node:http';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Worker } from '@playwright/test';

const EXTENSION_PATH = path.resolve(process.cwd(), '.output', 'chrome-mv3');

async function startLocalTestServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html lang="en"><head><title>Synthetic Target Page</title></head><body><h1>Target</h1></body></html>',
    );
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local HTTP server.');
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function launchExtensionContext(): Promise<{
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
}> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const extensionId = serviceWorker.url().split('/')[2];
  if (!extensionId) {
    await context.close();
    throw new Error('Could not resolve extension ID from service worker URL.');
  }
  return { context, extensionId, serviceWorker };
}

test.describe('PAFA Phase 1.3 Authorization Sync & Window Binding E2E (unmodified production build)', () => {
  test('already-open Side Panel syncs from session auth hint (simulated action event) and clears stale hint when Chrome activeTab permission is absent', async () => {
    const server = await startLocalTestServer();
    const { context, extensionId, serviceWorker } = await launchExtensionContext();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      const webPage = await context.newPage();
      await webPage.goto(`${server.baseUrl}/apply`);

      const sidepanel = await context.newPage();
      sidepanel.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      sidepanel.on('pageerror', (err) => pageErrors.push(err.message));

      await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      await expect(sidepanel.getByRole('heading', { name: 'PAFA' })).toBeVisible();

      // Switch active tab in Window 1 to the HTTP webpage (no activeTab granted!)
      await webPage.bringToFront();

      const { windowId, webTabId } = await sidepanel.evaluate(async () => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: {
              windows: { getCurrent: () => Promise<{ id?: number }> };
              tabs: { query: (q: { active: boolean; windowId: number }) => Promise<Array<{ id?: number }>> };
            };
          }
        ).chrome;
        const win = await chromeApi.windows.getCurrent();
        const tabs = await chromeApi.tabs.query({ active: true, windowId: win.id! });
        return { windowId: win.id!, webTabId: tabs[0]?.id ?? -1 };
      });
      expect(windowId).toBeGreaterThanOrEqual(0);
      expect(webTabId).toBeGreaterThanOrEqual(0);

      // Without tabs permission or activeTab grant, initial status must be Authorization Required
      await expect(sidepanel.getByText('Authorization Required', { exact: true })).toBeAttached();

      // Simulated session update for ANOTHER window must NOT flip our panel to Ready
      await serviceWorker.evaluate(
        async ({ otherWindowId, tabId }) => {
          const chromeApi = (
            globalThis as unknown as {
              chrome: { storage: { session: { set: (v: Record<string, unknown>) => Promise<void> } } };
            }
          ).chrome;
          await chromeApi.storage.session.set({
            pafa_authorization_changed: {
              tabId,
              windowId: otherWindowId,
              eventId: 'other-window-event',
            },
          });
        },
        { otherWindowId: windowId + 999, tabId: webTabId },
      );
      await expect(sidepanel.getByText('Authorization Required', { exact: true })).toBeAttached();

      // Simulated toolbar authorization session update for THIS window & tab refreshes already-open Side Panel live
      await serviceWorker.evaluate(
        async ({ targetWindowId, tabId, origin }) => {
          const chromeApi = (
            globalThis as unknown as {
              chrome: { storage: { session: { set: (v: Record<string, unknown>) => Promise<void> } } };
            }
          ).chrome;
          await chromeApi.storage.session.set({
            pafa_session_authorized_tabs: {
              [String(tabId)]: {
                tabId,
                windowId: targetWindowId,
                origin,
                grantedAt: Date.now(),
              },
            },
            pafa_authorization_changed: {
              tabId,
              windowId: targetWindowId,
              eventId: 'same-window-auth-event',
            },
          });
        },
        { targetWindowId: windowId, tabId: webTabId, origin: server.baseUrl },
      );

      await expect(sidepanel.getByText('Ready', { exact: true })).toBeAttached();
      await expect(
        sidepanel.getByText(
          'Toolbar authorization recorded for this tab. Click Check Connection to verify access.',
        ),
      ).toBeAttached();

      // Explicit check with cached hint ONLY (no real native activeTab permission on unmodified build)
      // must still be blocked by Chrome scripting enforcement and clear the stale session hint.
      const checkBtn = sidepanel.getByRole('button', { name: 'Check Connection' });
      await checkBtn.evaluate((el) => (el as HTMLButtonElement).click());

      await expect(sidepanel.getByText('Authorization Required', { exact: true })).toBeAttached();

      const storedAfterDeny = await serviceWorker.evaluate(async (tabId) => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: {
              storage: {
                session: {
                  get: (k: string) => Promise<Record<string, Record<string, unknown> | undefined>>;
                };
              };
            };
          }
        ).chrome;
        const data = await chromeApi.storage.session.get('pafa_session_authorized_tabs');
        return data.pafa_session_authorized_tabs?.[String(tabId)] ?? null;
      }, webTabId);
      expect(storedAfterDeny).toBeNull();

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      await server.close();
    }
  });

  test('enforces strict window and tab ownership across multiple browser windows', async () => {
    const server = await startLocalTestServer();
    const { context, extensionId, serviceWorker } = await launchExtensionContext();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      const webPageWin1 = await context.newPage();
      await webPageWin1.goto(`${server.baseUrl}/window-1`);

      const sidepanelWin1 = await context.newPage();
      sidepanelWin1.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      sidepanelWin1.on('pageerror', (err) => pageErrors.push(err.message));

      await sidepanelWin1.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      await expect(sidepanelWin1.getByRole('heading', { name: 'PAFA' })).toBeVisible();
      await webPageWin1.bringToFront();

      const { win1Id, win1TabId, win2Id } = await sidepanelWin1.evaluate(async () => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: {
              windows: {
                getCurrent: () => Promise<{ id?: number }>;
                create: (opts: {
                  url: string;
                  focused: boolean;
                }) => Promise<{ id?: number; tabs?: Array<{ id?: number }> }>;
              };
              tabs: {
                get: (id: number) => Promise<{ status?: string }>;
                query: (q: { active: boolean; windowId: number }) => Promise<Array<{ id?: number }>>;
              };
            };
          }
        ).chrome;
        const win1 = await chromeApi.windows.getCurrent();
        const win1Tabs = await chromeApi.tabs.query({ active: true, windowId: win1.id! });
        const win2 = await chromeApi.windows.create({ url: 'chrome://version', focused: true });
        const win2TabId = win2.tabs?.[0]?.id;
        if (typeof win2TabId === 'number') {
          for (let attempt = 0; attempt < 40; attempt += 1) {
            const tabState = await chromeApi.tabs.get(win2TabId);
            if (tabState.status === 'complete') break;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        return {
          win1Id: win1.id!,
          win1TabId: win1Tabs[0]?.id ?? -1,
          win2Id: win2.id!,
        };
      });

      expect(win2Id).not.toBe(win1Id);

      // Even though Window 2 (chrome://version) is now globally focused, targeting win1Id must target win1TabId (needs_gesture), NOT chrome://version (restricted)!
      const win1Response = await sidepanelWin1.evaluate(async (windowId) => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
          }
        ).chrome;
        return await chromeApi.runtime.sendMessage({
          type: 'PAFA_GET_TAB_STATUS',
          windowId,
        });
      }, win1Id);
      expect(win1Response).toMatchObject({
        ok: true,
        status: {
          state: 'needs_gesture',
          tabId: win1TabId,
        },
      });

      // Explicit check targeting Window 2 hits Chrome's real restriction on chrome://version even when tab.url is omitted
      const win2Response = await sidepanelWin1.evaluate(async (windowId) => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
          }
        ).chrome;
        return await chromeApi.runtime.sendMessage({
          type: 'PAFA_CHECK_TAB_CONNECTION',
          windowId,
        });
      }, win2Id);
      expect(win2Response).toMatchObject({
        ok: true,
        status: {
          state: 'restricted',
          reasonCode: 'RESTRICTED_URL',
        },
      });

      // Cross-window mismatch (Window 2 claiming Window 1's tabId) must fail closed
      const crossWindowMismatch = await sidepanelWin1.evaluate(
        async ({ windowId, tabId }) => {
          const chromeApi = (
            globalThis as unknown as {
              chrome: { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
            }
          ).chrome;
          return await chromeApi.runtime.sendMessage({
            type: 'PAFA_CHECK_TAB_CONNECTION',
            windowId,
            tabId,
          });
        },
        { windowId: win2Id, tabId: win1TabId },
      );
      expect(crossWindowMismatch).toMatchObject({
        ok: true,
        status: {
          state: 'error',
          tabId: win1TabId,
          reasonCode: 'NO_ACTIVE_TAB',
        },
      });

      // Closing Window 2 does not disturb Side Panel's resolved Window 1 binding
      await serviceWorker.evaluate(async (windowId) => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: { windows: { remove: (id: number) => Promise<void> } };
          }
        ).chrome;
        await chromeApi.windows.remove(windowId);
      }, win2Id);

      await expect(sidepanelWin1.getByText('Authorization Required', { exact: true })).toBeAttached();
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      await server.close();
    }
  });
});
