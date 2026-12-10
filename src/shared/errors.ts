import type { Phase1ErrorCode } from './messages';

export class PafaError extends Error {
  readonly code: Phase1ErrorCode;

  constructor(code: Phase1ErrorCode, message: string) {
    super(message);
    this.name = 'PafaError';
    this.code = code;
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && /user gesture/i.test(error.message)) return 'A user gesture is required.';
  return 'The browser could not complete the requested operation.';
}
