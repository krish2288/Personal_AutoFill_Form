import { z } from 'zod';

export const Phase1ErrorCodeSchema = z.enum([
  'NO_ACTIVE_TAB',
  'MISSING_ACTIVETAB_ACCESS',
  'RESTRICTED_URL',
  'INJECTION_FAILED',
  'NAVIGATION_INTERRUPTED',
  'CONTENT_SCRIPT_TIMEOUT',
  'UNAUTHORIZED_SENDER',
  'INVALID_PAYLOAD',
  'INTERNAL_ERROR',
]);

export type Phase1ErrorCode = z.infer<typeof Phase1ErrorCodeSchema>;

export const ThemeModeSchema = z.enum(['system', 'light', 'dark']);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

export const PageConnectivityReportSchema = z.object({
  origin: z.string().min(1).max(512),
  title: z.string().max(300),
  readyState: z.enum(['loading', 'interactive', 'complete']),
  visibilityState: z.enum(['visible', 'hidden', 'prerender']).or(z.string().max(32)),
  checkedAt: z.string().datetime(),
  roundTripVerified: z.boolean(),
});

export type PageConnectivityReport = z.infer<typeof PageConnectivityReportSchema>;

export const ConnectionStatusSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('idle'),
    message: z.string().max(300),
  }),
  z.object({
    state: z.literal('connected'),
    tabId: z.number().int().nonnegative(),
    report: PageConnectivityReportSchema,
  }),
  z.object({
    state: z.literal('restricted'),
    tabId: z.number().int().nonnegative().optional(),
    reasonCode: Phase1ErrorCodeSchema,
    message: z.string().max(400),
  }),
  z.object({
    state: z.literal('needs_gesture'),
    tabId: z.number().int().nonnegative().optional(),
    message: z.string().max(400),
  }),
  z.object({
    state: z.literal('error'),
    tabId: z.number().int().nonnegative().optional(),
    reasonCode: Phase1ErrorCodeSchema,
    message: z.string().max(400),
  }),
]);

export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

/** Messages accepted strictly from trusted extension UI pages (Side Panel, Dashboard). */
export const TrustedUiRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('PAFA_GET_TAB_STATUS'),
  }),
  z.object({
    type: z.literal('PAFA_CHECK_TAB_CONNECTION'),
  }),
  z.object({
    type: z.literal('PAFA_OPEN_DASHBOARD'),
    route: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('PAFA_GET_PRIVACY_SNAPSHOT'),
  }),
]);

export type TrustedUiRequest = z.infer<typeof TrustedUiRequestSchema>;

/** Messages accepted strictly from an authorized tab's injected content script. */
export const ContentScriptMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('PAFA_CONTENT_ACK'),
    nonce: z.string().uuid(),
    origin: z.string().min(1).max(512),
    title: z.string().max(300),
    readyState: z.enum(['loading', 'interactive', 'complete']),
    visibilityState: z.string().max(32),
  }),
]);

export type ContentScriptMessage = z.infer<typeof ContentScriptMessageSchema>;

/** Messages sent from Service Worker to the injected content script. */
export const BackgroundToContentMessageSchema = z.object({
  type: z.literal('PAFA_PING_CONTENT'),
  nonce: z.string().uuid(),
  expectedOrigin: z.string().min(1).max(512),
});

export type BackgroundToContentMessage = z.infer<typeof BackgroundToContentMessageSchema>;

export const PrivacySnapshotSchema = z.object({
  permissions: z.array(z.string()),
  origins: z.array(z.string()),
  storageAccessLevelEnforced: z.boolean(),
  minimumChromeVersion: z.string(),
  vaultStatus: z.literal('not_implemented_phase_2'),
});

export type PrivacySnapshot = z.infer<typeof PrivacySnapshotSchema>;

export const ServiceWorkerResponseSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    status: ConnectionStatusSchema.optional(),
    privacy: PrivacySnapshotSchema.optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: Phase1ErrorCodeSchema,
    message: z.string().max(400),
  }),
]);

export type ServiceWorkerResponse = z.infer<typeof ServiceWorkerResponseSchema>;
