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
  'STORAGE_ISOLATION_FAILED',
  'OPERATION_SUPERSEDED',
  'STALE_DOCUMENT',
  'SIDEPANEL_OPEN_FAILED',
  'INTERNAL_ERROR',
]);

export type Phase1ErrorCode = z.infer<typeof Phase1ErrorCodeSchema>;

export const ThemeModeSchema = z.enum(['system', 'light', 'dark']);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

export const DashboardRouteSchema = z.enum([
  'overview',
  'profiles',
  'resume',
  'answer-bank',
  'history',
  'settings',
  'privacy',
]);
export type DashboardRoute = z.infer<typeof DashboardRouteSchema>;

export const StorageIsolationStateSchema = z.enum([
  'uninitialized',
  'enforced',
  'unavailable',
  'failed',
]);
export type StorageIsolationState = z.infer<typeof StorageIsolationStateSchema>;

export const StorageIsolationStatusSchema = z
  .object({
    state: StorageIsolationStateSchema,
    localEnforced: z.boolean(),
    sessionEnforced: z.boolean(),
    reason: z.string().max(400).optional(),
    checkedAt: z.number().int().nonnegative().optional(),
  })
  .strict();

export type StorageIsolationStatus = z.infer<typeof StorageIsolationStatusSchema>;

export const LaunchDiagnosticSchema = z
  .object({
    code: z.literal('SIDEPANEL_OPEN_FAILED'),
    message: z.string().max(400),
    recoveryHint: z.string().max(400),
    occurredAt: z.number().int().nonnegative(),
  })
  .strict();

export type LaunchDiagnostic = z.infer<typeof LaunchDiagnosticSchema>;

export const PageConnectivityReportSchema = z
  .object({
    operationId: z.string().uuid(),
    documentId: z.string().min(1).max(128),
    url: z.string().min(1).max(2048),
    origin: z.string().min(1).max(512),
    title: z.string().max(300),
    readyState: z.enum(['loading', 'interactive', 'complete']),
    visibilityState: z.enum(['visible', 'hidden', 'prerender']).or(z.string().max(32)),
    checkedAt: z.string().datetime(),
    roundTripVerified: z.boolean(),
  })
  .strict();

export type PageConnectivityReport = z.infer<typeof PageConnectivityReportSchema>;

export const ConnectionStatusSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('idle'),
      tabId: z.number().int().nonnegative().optional(),
      message: z.string().max(300),
    })
    .strict(),
  z
    .object({
      state: z.literal('connected'),
      tabId: z.number().int().nonnegative(),
      report: PageConnectivityReportSchema,
    })
    .strict(),
  z
    .object({
      state: z.literal('restricted'),
      tabId: z.number().int().nonnegative().optional(),
      reasonCode: Phase1ErrorCodeSchema,
      message: z.string().max(400),
    })
    .strict(),
  z
    .object({
      state: z.literal('needs_gesture'),
      tabId: z.number().int().nonnegative().optional(),
      message: z.string().max(400),
    })
    .strict(),
  z
    .object({
      state: z.literal('error'),
      tabId: z.number().int().nonnegative().optional(),
      reasonCode: Phase1ErrorCodeSchema,
      message: z.string().max(400),
    })
    .strict(),
]);

export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

/** Messages accepted strictly from trusted extension UI pages (Side Panel, Dashboard) per role allowlist. */
export const TrustedUiRequestSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('PAFA_GET_TAB_STATUS'),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_CHECK_TAB_CONNECTION'),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_OPEN_DASHBOARD'),
      route: DashboardRouteSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_DISMISS_LAUNCH_DIAGNOSTIC'),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_GET_PRIVACY_SNAPSHOT'),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_GET_THEME'),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_SET_THEME'),
      mode: ThemeModeSchema,
    })
    .strict(),
]);

export type TrustedUiRequest = z.infer<typeof TrustedUiRequestSchema>;

/** Messages accepted strictly from an authorized tab's top-frame injected content script. */
export const ContentScriptMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('PAFA_CONTENT_ACK'),
      operationId: z.string().uuid(),
      nonce: z.string().uuid(),
      origin: z.string().min(1).max(512),
      title: z.string().max(300),
      readyState: z.enum(['loading', 'interactive', 'complete']),
      visibilityState: z.string().max(32),
    })
    .strict(),
]);

export type ContentScriptMessage = z.infer<typeof ContentScriptMessageSchema>;

/** Messages sent from Service Worker to the injected content script. */
export const BackgroundToContentMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('PAFA_PING_CONTENT'),
      operationId: z.string().uuid(),
      nonce: z.string().uuid(),
      expectedOrigin: z.string().min(1).max(512),
      expectedDocumentId: z.string().min(1).max(128),
      issuedAt: z.number().int().nonnegative(),
      expiresAt: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAFA_PROBE_LIVENESS'),
      expectedDocumentId: z.string().min(1).max(128),
    })
    .strict(),
]);

export type BackgroundToContentMessage = z.infer<typeof BackgroundToContentMessageSchema>;

export const BackgroundToUiEventSchema = z
  .object({
    type: z.literal('PAFA_TAB_CONTEXT_CHANGED'),
    tabId: z.number().int().nonnegative().optional(),
    reason: z
      .enum(['tab_activated', 'tab_updated', 'tab_removed', 'launch_diagnostic'])
      .optional(),
  })
  .strict();

export type BackgroundToUiEvent = z.infer<typeof BackgroundToUiEventSchema>;

export const PrivacySnapshotSchema = z
  .object({
    permissions: z.array(z.string()),
    origins: z.array(z.string()),
    storageAccessLevelEnforced: z.boolean(),
    storageIsolation: StorageIsolationStatusSchema,
    launchDiagnostic: LaunchDiagnosticSchema.nullable().optional(),
    minimumChromeVersion: z.string(),
    vaultStatus: z.literal('not_implemented_phase_2'),
  })
  .strict();

export type PrivacySnapshot = z.infer<typeof PrivacySnapshotSchema>;

export const ServiceWorkerResponseSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      status: ConnectionStatusSchema.optional(),
      privacy: PrivacySnapshotSchema.optional(),
      theme: ThemeModeSchema.optional(),
      launchDiagnostic: LaunchDiagnosticSchema.nullable().optional(),
      accepted: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      code: Phase1ErrorCodeSchema,
      message: z.string().max(400),
      recoveryHint: z.string().max(400).optional(),
    })
    .strict(),
]);

export type ServiceWorkerResponse = z.infer<typeof ServiceWorkerResponseSchema>;
