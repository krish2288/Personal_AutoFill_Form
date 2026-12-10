import { browser } from 'wxt/browser';
import {
  ConnectionStatusSchema,
  ThemeModeSchema,
  type ConnectionStatus,
  type ThemeMode,
} from './messages';

const THEME_STORAGE_KEY = 'pafa_ui_theme_mode';
const SESSION_AUTHORIZED_TABS_KEY = 'pafa_session_authorized_tabs';
const SESSION_CHALLENGE_KEY = 'pafa_session_pending_challenge';
const SESSION_LAST_STATUS_KEY = 'pafa_session_last_status';

export interface AuthorizedTabRecord {
  tabId: number;
  origin: string;
  grantedAt: number;
}

export interface PendingChallengeRecord {
  tabId: number;
  nonce: string;
  expectedOrigin: string;
  createdAt: number;
  acknowledged: boolean;
}

let accessLevelApplied = false;

/**
 * Enforces TRUSTED_CONTEXTS on local and session storage areas so untrusted content
 * scripts can never read extension storage directly.
 */
export async function ensureTrustedStorageAccessLevels(): Promise<boolean> {
  try {
    if (typeof browser.storage.local.setAccessLevel === 'function') {
      await browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    }
    if (typeof browser.storage.session?.setAccessLevel === 'function') {
      await browser.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    }
    accessLevelApplied = true;
    return true;
  } catch {
    return false;
  }
}

export function isTrustedStorageAccessApplied(): boolean {
  return accessLevelApplied;
}

export async function getThemePreference(): Promise<ThemeMode> {
  const result = await browser.storage.local.get(THEME_STORAGE_KEY);
  const parsed = ThemeModeSchema.safeParse(result[THEME_STORAGE_KEY]);
  return parsed.success ? parsed.data : 'system';
}

export async function setThemePreference(mode: ThemeMode): Promise<void> {
  const valid = ThemeModeSchema.parse(mode);
  await browser.storage.local.set({ [THEME_STORAGE_KEY]: valid });
}

export async function recordAuthorizedTab(record: AuthorizedTabRecord): Promise<void> {
  const existing = await getAuthorizedTabsMap();
  existing[String(record.tabId)] = record;
  await browser.storage.session.set({ [SESSION_AUTHORIZED_TABS_KEY]: existing });
}

export async function getAuthorizedTab(tabId: number): Promise<AuthorizedTabRecord | null> {
  const existing = await getAuthorizedTabsMap();
  return existing[String(tabId)] ?? null;
}

export async function clearAuthorizedTab(tabId: number): Promise<void> {
  const existing = await getAuthorizedTabsMap();
  if (String(tabId) in existing) {
    delete existing[String(tabId)];
    await browser.storage.session.set({ [SESSION_AUTHORIZED_TABS_KEY]: existing });
  }
}

async function getAuthorizedTabsMap(): Promise<Record<string, AuthorizedTabRecord>> {
  const data = await browser.storage.session.get(SESSION_AUTHORIZED_TABS_KEY);
  const raw = data[SESSION_AUTHORIZED_TABS_KEY];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, AuthorizedTabRecord>;
  }
  return {};
}

export async function setPendingChallenge(challenge: PendingChallengeRecord): Promise<void> {
  await browser.storage.session.set({ [SESSION_CHALLENGE_KEY]: challenge });
}

export async function getPendingChallenge(): Promise<PendingChallengeRecord | null> {
  const data = await browser.storage.session.get(SESSION_CHALLENGE_KEY);
  const raw = data[SESSION_CHALLENGE_KEY];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as PendingChallengeRecord;
  }
  return null;
}

export async function clearPendingChallenge(): Promise<void> {
  await browser.storage.session.remove(SESSION_CHALLENGE_KEY);
}

export async function saveLastConnectionStatus(status: ConnectionStatus): Promise<void> {
  const validated = ConnectionStatusSchema.parse(status);
  await browser.storage.session.set({ [SESSION_LAST_STATUS_KEY]: validated });
}

export async function getLastConnectionStatus(): Promise<ConnectionStatus> {
  const data = await browser.storage.session.get(SESSION_LAST_STATUS_KEY);
  const parsed = ConnectionStatusSchema.safeParse(data[SESSION_LAST_STATUS_KEY]);
  return parsed.success
    ? parsed.data
    : {
        state: 'idle',
        message: 'Ready. Click Check Connection to verify the active webpage.',
      };
}
