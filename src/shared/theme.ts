import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { ServiceWorkerResponseSchema, type ThemeMode } from './messages';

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
  themeError: string | null;
} {
  const [theme, setTheme] = useState<ThemeMode>('system');
  const [themeError, setThemeError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void browser.runtime
      .sendMessage({ type: 'PAFA_GET_THEME' })
      .then((raw) => {
        if (!active) return;
        const parsed = ServiceWorkerResponseSchema.safeParse(raw);
        if (parsed.success && parsed.data.ok && parsed.data.theme) {
          setTheme(parsed.data.theme);
          applyThemeToDocument(parsed.data.theme);
          setThemeError(null);
        } else if (parsed.success && !parsed.data.ok) {
          setThemeError(parsed.data.message);
        }
      })
      .catch(() => {
        if (!active) return;
        setThemeError('Unable to load saved theme preference from protected storage.');
      });

    const onStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const change = changes['pafa_ui_theme_mode'];
      if (
        change?.newValue === 'system' ||
        change?.newValue === 'light' ||
        change?.newValue === 'dark'
      ) {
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
    try {
      const raw = await browser.runtime.sendMessage({ type: 'PAFA_SET_THEME', mode: next });
      const parsed = ServiceWorkerResponseSchema.safeParse(raw);
      if (parsed.success && !parsed.data.ok) {
        setThemeError(parsed.data.message);
      } else {
        setThemeError(null);
      }
    } catch {
      setThemeError('Unable to persist theme preference because protected storage is unavailable.');
    }
  };

  return { theme, updateTheme, themeError };
}
