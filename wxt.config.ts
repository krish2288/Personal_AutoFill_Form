import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  publicDir: 'src/public',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: ({ browser }) => ({
    name: 'Personal Auto Fill Assistance',
    short_name: 'PAFA',
    description:
      'Local-first intelligent form assistant foundation (Phase 1 — connectivity and UI shell).',
    version: '0.1.0',
    ...(browser === 'chrome' || browser === 'edge'
      ? { minimum_chrome_version: '120' }
      : {}),
    permissions: ['activeTab', 'scripting', 'storage', 'sidePanel'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: 'Open PAFA Side Panel',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    options_ui: {
      page: 'dashboard.html',
      open_in_tab: true,
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
  }),
});
