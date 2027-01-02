import { CueviaError } from "../core/errors";

/** Public configuration accepted at bootstrap. */
export interface CueviaConfig {
  readonly capture?: CaptureConfig;
}

export interface CaptureConfig {
  /**
   * Explicit opt-in for behavioural capture. Omitted or `false` means the
   * runtime can never start capture, even if consent is later granted.
   */
  readonly enabled?: boolean;
}

export interface ResolvedCueviaConfig {
  readonly capture: ResolvedCaptureConfig;
}

export interface ResolvedCaptureConfig {
  readonly enabled: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) {
      throw new CueviaError("INVALID_CONFIG", `Unknown configuration key: ${path}.${key}`);
    }
  }
}

/**
 * Validate and freeze configuration. Unknown keys are rejected instead of
 * ignored so a misspelt safety option cannot silently fall back to defaults.
 */
export function resolveCueviaConfig(input?: CueviaConfig): ResolvedCueviaConfig {
  if (input === undefined) {
    return freezeConfig(false);
  }
  if (!isPlainRecord(input)) {
    throw new CueviaError("INVALID_CONFIG", "Configuration must be a plain object.");
  }
  rejectUnknownKeys(input, ["capture"], "cuevia");

  let captureEnabled = false;
  const capture: unknown = input.capture;
  if (capture !== undefined) {
    if (!isPlainRecord(capture)) {
      throw new CueviaError("INVALID_CONFIG", "cuevia.capture must be a plain object.");
    }
    rejectUnknownKeys(capture, ["enabled"], "cuevia.capture");
    if (capture.enabled !== undefined) {
      if (typeof capture.enabled !== "boolean") {
        throw new CueviaError("INVALID_CONFIG", "cuevia.capture.enabled must be a boolean.");
      }
      captureEnabled = capture.enabled;
    }
  }

  return freezeConfig(captureEnabled);
}

function freezeConfig(captureEnabled: boolean): ResolvedCueviaConfig {
  return Object.freeze({
    capture: Object.freeze({ enabled: captureEnabled }),
  });
}
