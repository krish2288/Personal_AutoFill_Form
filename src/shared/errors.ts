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
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.slice(0, 300);
  }
  return 'An unexpected error occurred.';
}
