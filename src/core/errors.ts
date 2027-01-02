export type CueviaErrorCode =
  "INVALID_CONFIG" | "CONFIG_CONFLICT" | "INVALID_CONSENT_SCOPE" | "INVALID_CONSENT_STATUS";

/**
 * Base error for SDK boundary failures. Browser bundles use `code` rather than
 * message matching so host integrations can handle failures deterministically.
 */
export class CueviaError extends Error {
  readonly code: CueviaErrorCode;

  constructor(code: CueviaErrorCode, message: string) {
    super(message);
    this.name = "CueviaError";
    this.code = code;
  }
}
