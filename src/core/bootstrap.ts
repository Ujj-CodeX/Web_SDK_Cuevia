import {
  resolveCueviaConfig,
  type CueviaConfig,
  type ResolvedCueviaConfig,
} from "../config/config";
import { CueviaError } from "./errors";
import { CueviaRuntime } from "./runtime";

const runtimesByDocument = new WeakMap<Document, CueviaRuntime>();

function currentDocument(): Document | null {
  return typeof document === "undefined" ? null : document;
}

function configsEqual(left: ResolvedCueviaConfig, right: ResolvedCueviaConfig): boolean {
  return left.capture.enabled === right.capture.enabled;
}

/**
 * Create or return the single runtime bound to the current browser document.
 *
 * Properties:
 * - Loading the SDK does not call this; the host opts in explicitly.
 * - Repeated calls with the same resolved configuration return the same runtime.
 * - A different configuration is rejected with `CONFIG_CONFLICT` rather than
 *   silently changing an existing runtime's safety settings.
 * - `destroy()` releases the document binding so a later call creates a new one.
 * - Without a DOM (SSR or Node), each call returns an isolated runtime that
 *   reports `no_document` when started.
 */
export function bootstrap(config?: CueviaConfig): CueviaRuntime {
  const resolvedConfig = resolveCueviaConfig(config);
  const doc = currentDocument();
  if (!doc) {
    return new CueviaRuntime(resolvedConfig, null);
  }

  const existing = runtimesByDocument.get(doc);
  if (existing) {
    if (configsEqual(existing.config, resolvedConfig)) {
      return existing;
    }
    throw new CueviaError(
      "CONFIG_CONFLICT",
      "Cuevia is already bootstrapped for this document with a different configuration. " +
        "Reuse the existing runtime or destroy it before bootstrapping again.",
    );
  }

  const runtime: CueviaRuntime = new CueviaRuntime(resolvedConfig, doc, () => {
    if (runtimesByDocument.get(doc) === runtime) {
      runtimesByDocument.delete(doc);
    }
  });
  runtimesByDocument.set(doc, runtime);
  return runtime;
}

/** Return the runtime bound to the current document, if one is bootstrapped. */
export function getRuntime(): CueviaRuntime | undefined {
  const doc = currentDocument();
  return doc ? runtimesByDocument.get(doc) : undefined;
}
