import type { browser } from 'wxt/browser';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

const EXTENSION_PATH = path.resolve(process.cwd(), '.output', 'chrome-mv3');

async function startLocalTestServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const reqPath = req.url ?? '/';
    if (reqPath === '/form-b') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html lang="en"><head><title>Synthetic Form B</title></head><body><h1>Form B</h1></body></html>',
      );
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html lang="en"><head><title>Synthetic Form A</title></head><body><h1>Form A</h1><form><label for="n">Name</label><input id="n" type="text" /></form></body></html>',
    );
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local test HTTP server.');
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function launchExtensionContext(extPath = EXTENSION_PATH): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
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
  return { context, extensionId };
}

async function sendExtensionMessage(
  page: Page,
  payload: unknown,
): Promise<Record<string, unknown>> {
  return await page.evaluate(async (msg) => {
    const extApi = (
      globalThis as unknown as {
        chrome: { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
      }
    ).chrome;
    return await extApi.runtime.sendMessage(msg);
  }, payload);
}

test.describe('PAFA Phase 1 MV3 Extension E2E', () => {
  test('generated manifest enforces Phase 1 least-privilege policy', async () => {
    const raw = await fs.readFile(path.join(EXTENSION_PATH, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(raw) as Record<string, unknown>;

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('Personal Auto Fill Assistance');
    expect(manifest.short_name).toBe('PAFA');
    expect(manifest.minimum_chrome_version).toBe('120');
    expect(manifest.permissions).toEqual(['activeTab', 'scripting', 'storage', 'sidePanel']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect((manifest.action as Record<string, unknown>)?.default_popup).toBeUndefined();
    expect((manifest.side_panel as Record<string, unknown>)?.default_path).toBe('sidepanel.html');
    expect(
      (manifest.content_security_policy as Record<string, string>)?.extension_pages,
    ).not.toContain('unsafe-eval');

    const icons = manifest.icons as Record<string, string>;
    for (const relPath of Object.values(icons)) {
      const stat = await fs.stat(path.join(EXTENSION_PATH, relPath));
      expect(stat.size).toBeGreaterThan(0);
    }
  });

  test('dashboard loads, navigates all sections, persists settings, and passes axe-core', async () => {
    const { context, extensionId } = await launchExtensionContext();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      const page = await context.newPage();
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await expect(page.getByRole('heading', { name: 'PAFA Foundation Overview' })).toBeVisible();

      const overviewAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(overviewAxe.violations).toEqual([]);

      for (const label of ['Profiles', 'Résumé Management', 'Answer Bank', 'History']) {
        await page.getByRole('button', { name: new RegExp(label) }).click();
        await expect(page.getByText(/Not Yet Implemented/i)).toBeVisible();
      }

      await page.getByRole('button', { name: 'Privacy & Security' }).click();
      await expect(page.getByRole('heading', { name: 'Privacy & Security' })).toBeVisible();
      await expect(page.getByText('activeTab, scripting, sidePanel, storage')).toBeVisible();
      await expect(page.getByText(/TRUSTED_CONTEXTS/)).toBeVisible();
      const privacyAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(privacyAxe.violations).toEqual([]);

      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('button', { name: 'Dark' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      const settingsAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(settingsAxe.violations).toEqual([]);

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('sidepanel renders cleanly, passes axe-core, handles restricted pages and rejects malformed messages', async () => {
    const server = await startLocalTestServer();
    const { context, extensionId } = await launchExtensionContext();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      const sidepanel = await context.newPage();
      sidepanel.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      sidepanel.on('pageerror', (err) => pageErrors.push(err.message));

      await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      await expect(sidepanel.getByRole('heading', { name: 'PAFA' })).toBeVisible();
      await expect(sidepanel.getByRole('button', { name: 'Check Connection' })).toBeVisible();

      const sidepanelAxe = await new AxeBuilder({ page: sidepanel })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze();
      expect(sidepanelAxe.violations).toEqual([]);

      // Active tab is sidepanel (chrome-extension://) -> Restricted Page
      await sidepanel.getByRole('button', { name: 'Check Connection' }).click();
      await expect(sidepanel.getByText('Restricted Page', { exact: true })).toBeVisible();

      // Malformed, forged, and cross-role escalation message rejection (CX-P1-05)
      const rejectedMalformed = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_UNSUPPORTED_OP',
      });
      expect(rejectedMalformed).toEqual({
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Malformed request from extension UI.',
      });

      const rejectedBadRoute = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_OPEN_DASHBOARD',
        route: '../evil',
      });
      expect(rejectedBadRoute).toEqual({
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Malformed request from extension UI.',
      });

      const rejectedRoleEscalationFromSidepanel = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_GET_PRIVACY_SNAPSHOT',
      });
      expect(rejectedRoleEscalationFromSidepanel).toMatchObject({
        ok: false,
        code: 'UNAUTHORIZED_SENDER',
      });

      const dashboardPage = await context.newPage();
      await dashboardPage.goto(`chrome-extension://${extensionId}/dashboard.html`);
      const rejectedRoleEscalationFromDashboard = await sendExtensionMessage(dashboardPage, {
        type: 'PAFA_CHECK_TAB_CONNECTION',
      });
      expect(rejectedRoleEscalationFromDashboard).toMatchObject({
        ok: false,
        code: 'UNAUTHORIZED_SENDER',
      });
      await dashboardPage.close();

      const rejectedForgedAck = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_CONTENT_ACK',
        operationId: '44444444-4444-4444-8444-444444444444',
        nonce: '33333333-3333-4333-8333-333333333333',
        origin: 'https://evil.example',
        title: 'Spoof',
        readyState: 'complete',
        visibilityState: 'visible',
      });
      expect(rejectedForgedAck).toEqual({
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Malformed request from extension UI.',
      });

      // Open HTTP page without toolbar gesture -> activeTab must NOT be bypassed
      const webPage = await context.newPage();
      await webPage.goto(`${server.baseUrl}/form-a`);
      await expect(webPage).toHaveTitle('Synthetic Form A');

      const pageHasChromeStorage = await webPage.evaluate(() => {
        return (
          typeof (globalThis as { chrome?: { storage?: unknown } }).chrome?.storage !== 'undefined'
        );
      });
      expect(pageHasChromeStorage).toBe(false);

      await webPage.bringToFront();
      const ungrantedResult = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_CHECK_TAB_CONNECTION',
      });
      expect(ungrantedResult.ok).toBe(true);
      expect((ungrantedResult.status as { state: string }).state).toBe('needs_gesture');

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      await server.close();
    }
  });

  async function withLoopbackExtension(run: (context: BrowserContext, extensionId: string, origin: string) => Promise<void>) {
    // Ephemeral test-only manifest copy scoping host_permissions solely to 127.0.0.1
    // because Playwright cannot click Chrome's native toolbar icon to grant activeTab.
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pafa-e2e-'));
    await fs.cp(EXTENSION_PATH, tmpDir, { recursive: true });
    const manifestPath = path.join(tmpDir, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest.host_permissions = ['http://127.0.0.1/*'];
    await fs.writeFile(manifestPath, JSON.stringify(manifest), 'utf8');

    const server = await startLocalTestServer();
    const { context, extensionId } = await launchExtensionContext(tmpDir);

    try {
      await run(context, extensionId, server.baseUrl);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  test('executes real document-bound scripting round-trip on authorized local origin', async () => {
    await withLoopbackExtension(async (context, extensionId, origin) => {
      const sidepanel = await context.newPage();
      await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

      const webPage = await context.newPage();
      await webPage.goto(`${origin}/form-a`);
      await expect(webPage).toHaveTitle('Synthetic Form A');
      await webPage.bringToFront();

      const connectedRes = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_CHECK_TAB_CONNECTION',
      });
      const connectedStatus = connectedRes.status as {
        state: string;
        tabId: number;
        report: {
          operationId: string;
          documentId: string;
          url: string;
          origin: string;
          title: string;
          roundTripVerified: boolean;
        };
      };

      expect(connectedRes.ok).toBe(true);
      expect(connectedStatus.state).toBe('connected');
      expect(connectedStatus.report.origin).toBe(origin);
      expect(connectedStatus.report.url).toBe(`${origin}/form-a`);
      expect(connectedStatus.report.documentId.length).toBeGreaterThan(0);
      expect(connectedStatus.report.operationId.length).toBeGreaterThan(0);
      expect(connectedStatus.report.title).toBe('Synthetic Form A');
      expect(connectedStatus.report.roundTripVerified).toBe(true);

      // CX-P1-01: Verify actual extension ISOLATED content-script world cannot read local OR session storage
      const isolatedStorageProbe = await sidepanel.evaluate(async (tabId) => {
        const extApi = (
          globalThis as unknown as {
            chrome: {
              scripting: {
                executeScript: (opts: {
                  target: { tabId: number };
                  world: 'ISOLATED';
                  func: () => Promise<{ localAllowed: boolean; sessionAllowed: boolean }>;
                }) => Promise<Array<{ result: { localAllowed: boolean; sessionAllowed: boolean } }>>;
              };
            };
          }
        ).chrome;

        const results = await extApi.scripting.executeScript({
          target: { tabId },
          world: 'ISOLATED',
          func: async () => {
            const storageApi = (
              globalThis as unknown as {
                chrome?: {
                  storage?: {
                    local?: { get: (k: null) => Promise<unknown> };
                    session?: { get: (k: null) => Promise<unknown> };
                  };
                };
              }
            ).chrome?.storage;

            let localAllowed = false;
            if (storageApi?.local) {
              try {
                await storageApi.local.get(null);
                localAllowed = true;
              } catch {
                localAllowed = false;
              }
            }

            let sessionAllowed = false;
            if (storageApi?.session) {
              try {
                await storageApi.session.get(null);
                sessionAllowed = true;
              } catch {
                sessionAllowed = false;
              }
            }

            return { localAllowed, sessionAllowed };
          },
        });
        return results[0]?.result;
      }, connectedStatus.tabId);

      expect(isolatedStorageProbe).toEqual({
        localAllowed: false,
        sessionAllowed: false,
      });

      // Verify Side Panel React UI updated live to show the real connected state
      await expect(sidepanel.getByText('Connected', { exact: true })).toBeVisible();
      await expect(sidepanel.getByText('Synthetic Form A')).toBeVisible();
      await expect(sidepanel.getByText('Verified round-trip')).toBeVisible();

      // CX-P1-04: Navigate webpage same-origin to Form B -> stale connected state MUST invalidate immediately BEFORE re-check
      await webPage.goto(`${origin}/form-b`);
      await expect(webPage).toHaveTitle('Synthetic Form B');
      await webPage.bringToFront();

      const invalidatedStatusRes = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_GET_TAB_STATUS',
      });
      expect(invalidatedStatusRes.ok).toBe(true);
      expect((invalidatedStatusRes.status as { state: string }).state).toBe('idle');
      await expect(sidepanel.getByText('Ready', { exact: true })).toBeVisible();

      const secondCheck = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_CHECK_TAB_CONNECTION',
      });
      const secondStatus = secondCheck.status as {
        state: string;
        report: { documentId: string; url: string; title: string };
      };
      expect(secondCheck.ok).toBe(true);
      expect(secondStatus.state).toBe('connected');
      expect(secondStatus.report.title).toBe('Synthetic Form B');
      expect(secondStatus.report.url).toBe(`${origin}/form-b`);
      expect(secondStatus.report.documentId).not.toBe(connectedStatus.report.documentId);
      await expect(sidepanel.getByText('Synthetic Form B')).toBeVisible();

      // CX-P1-04: Closing webPage clears active tab context cleanly
      await webPage.close();
      await sidepanel.bringToFront();
      await expect(sidepanel.getByText('Restricted Page', { exact: true })).toBeVisible();

      // CX-P1-03: Concurrent and rapid connection checks across two tabs isolate state cleanly
      const tabOne = await context.newPage();
      await tabOne.goto(`${origin}/form-a`);
      const tabTwo = await context.newPage();
      await tabTwo.goto(`${origin}/form-b`);

      await tabOne.bringToFront();
      const [rapidFirst, rapidSecond] = await Promise.all([
        sendExtensionMessage(sidepanel, { type: 'PAFA_CHECK_TAB_CONNECTION' }),
        sendExtensionMessage(sidepanel, { type: 'PAFA_CHECK_TAB_CONNECTION' }),
      ]);
      expect(rapidFirst.ok || rapidSecond.ok).toBe(true);
      expect(rapidSecond.ok).toBe(true);
      expect((rapidSecond.status as { state: string }).state).toBe('connected');

      await tabTwo.bringToFront();
      const tabTwoCheck = await sendExtensionMessage(sidepanel, {
        type: 'PAFA_CHECK_TAB_CONNECTION',
      });
      expect(tabTwoCheck.ok).toBe(true);
      expect((tabTwoCheck.status as { state: string; report: { title: string } }).state).toBe(
        'connected',
      );
      expect(
        (tabTwoCheck.status as { report: { title: string } }).report.title,
      ).toBe('Synthetic Form B');
    });
  });

  test('preserves the latest published result and releases panel controls across tab switches', async () => {
    await withLoopbackExtension(async (context, extensionId, origin) => {
      const panel = await context.newPage();
      await panel.goto('chrome-extension://' + extensionId + '/sidepanel.html');
      const other = await context.newPage();
      await other.goto(origin + '/form-b');
      const target = await context.newPage();
      await target.goto(origin + '/form-a');
      await target.bringToFront();
      const worker = context.serviceWorkers()[0]!;
      type Barrier = { entered: Promise<void>; release: () => void };
      type TestGlobal = typeof globalThis & { __testBarrier: Barrier; chrome: typeof browser };
      const install = async (method: 'get' | 'executeScript' | 'set') => {
        await worker.evaluate(method => {
          const scope = globalThis as TestGlobal;
          const api = method === 'get' ? scope.chrome.tabs : method === 'set' ? scope.chrome.storage.session : scope.chrome.scripting;
          const original = Reflect.get(api, method);
          let signal!: () => void;
          const entered = new Promise<void>(resolve => { signal = resolve; });
          let release!: () => void;
          const wait = new Promise<void>(resolve => { release = resolve; });
          scope.__testBarrier = {entered, release};
          Reflect.set(api, method, async (...args: unknown[]) => {
            if (method === 'executeScript' && (args[0] as {target: {documentIds?: string[]}}).target.documentIds) return Reflect.apply(original, api, args);
            Reflect.set(api, method, original);
            signal();
            await wait;
            return Reflect.apply(original, api, args);
          });
        }, method);
      };
      const entered = () => worker.evaluate(() => (globalThis as TestGlobal).__testBarrier.entered);
      const release = () => worker.evaluate(() => (globalThis as TestGlobal).__testBarrier.release());
      const check = () => sendExtensionMessage(panel, {type:'PAFA_CHECK_TAB_CONNECTION'});
      const status = () => sendExtensionMessage(panel, {type:'PAFA_GET_TAB_STATUS'});

      await install('get');
      const older = check();
      await entered();
      const newer = await check();
      await release();
      expect((await older).status).toMatchObject({state:'error',reasonCode:'OPERATION_SUPERSEDED'});
      expect(newer.status).toMatchObject({state:'connected'});
      expect((await status()).status).toEqual(newer.status);

      // Delay the old storage notification past a new publication. It carries no report.
      await install('set');
      await check();
      await entered();
      const latest = await check();
      await release();
      expect((await status()).status).toEqual(latest.status);

      await install('executeScript');
      await panel.getByRole('button',{name:'Check Connection',exact:true}).dispatchEvent('click');
      await entered();
      await expect(panel.getByRole('button',{name:/^Checking/})).toBeDisabled();
      await other.bringToFront();
      await expect(panel.getByText('Ready',{exact:true})).toBeVisible();
      await release();
      await expect(panel.getByRole('button',{name:'Check Connection',exact:true})).toBeEnabled();
      await expect(panel.getByRole('button',{name:'Refresh Status'})).toBeEnabled();

      // A browser API may finish after the deadline. The controls and report must recover first.
      await install('executeScript');
      await panel.getByRole('button',{name:'Check Connection',exact:true}).dispatchEvent('click');
      await entered();
      await expect(panel.getByText('Connection Error',{exact:true})).toBeVisible({timeout: 10000});
      await expect(panel.getByRole('button',{name:'Check Connection',exact:true})).toBeEnabled();
      await release();
      expect((await status()).status).toMatchObject({state:'error',reasonCode:'CONTENT_SCRIPT_TIMEOUT'});

      // Stop the worker with an outstanding native request. Its successor starts with no owner.
      await install('executeScript');
      const interrupted = check().then(() => undefined, () => undefined);
      await entered();
      const session = await context.newCDPSession(panel);
      const {targetInfos} = await session.send('Target.getTargets');
      const extensionWorker = targetInfos.find(t => t.type === 'service_worker' && t.url === worker.url());
      expect(extensionWorker).toBeDefined();
      await session.send('Target.closeTarget',{targetId:extensionWorker!.targetId});
      await session.detach();
      await interrupted;
      await target.bringToFront();
      expect((await status()).status).toMatchObject({state:'idle'});
    });
  });
});
