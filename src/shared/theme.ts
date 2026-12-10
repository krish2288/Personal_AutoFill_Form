import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { ThemeMode } from './messages';
import { getThemePreference, setThemePreference } from './storage';

export function applyThemeToDocument(mode: ThemeMode): void {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  meta.content = mode === 'system' ? 'light dark' : mode;
  document.documentElement.dataset.theme = mode;
}

export function useThemeMode(): {
  theme: ThemeMode;
  updateTheme: (next: ThemeMode) => Promise<void>;
} {
  const [theme, setTheme] = useState<ThemeMode>('system');

  useEffect(() => {
    let active = true;
    void getThemePreference().then((stored) => {
      if (!active) return;
      setTheme(stored);
      applyThemeToDocument(stored);
    });

    const onStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const change = changes['pafa_ui_theme_mode'];
      if (change?.newValue === 'system' || change?.newValue === 'light' || change?.newValue === 'dark') {
        setTheme(change.newValue);
        applyThemeToDocument(change.newValue);
      }
    };

    browser.storage.onChanged.addListener(onStorageChange);
    return () => {
      active = false;
      browser.storage.onChanged.removeListener(onStorageChange);
    };
  }, []);

  const updateTheme = async (next: ThemeMode): Promise<void> => {
    setTheme(next);
    applyThemeToDocument(next);
    await setThemePreference(next);
  };

  return { theme, updateTheme };
}
