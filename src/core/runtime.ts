import {
  resolveCueviaConfig,
  type CueviaConfig,
  type ResolvedCueviaConfig,
} from "../config/config";
import {
  assertConsentStatus,
  CAPTURE_CONSENT_SCOPE,
  ConsentGate,
  type ConsentState,
  type ConsentStatus,
} from "../policy/consent";
import { ConsentPrivacyPolicy, type PrivacyPolicy } from "../policy/privacy-policy";
import { EVENT_CONTRACT_VERSION, SDK_VERSION } from "../version";

/**
 * Runtime lifecycle. `started` means the runtime lifecycle is active under a
 * valid configuration and consent grant. In D01 it attaches no scanner,
 * observer or transport, so capture itself remains inactive.
 */
export type RuntimeState = "idle" | "started" | "stopped" | "destroyed";

export type StartBlockedReason =
  "capture_disabled" | "consent_required" | "no_document" | "destroyed";

export type StartResult =
  | { readonly started: true; readonly alreadyStarted: boolean }
  | { readonly started: false; readonly reason: StartBlockedReason };

export interface CueviaRuntimeStatus {
  readonly state: RuntimeState;
  readonly sdkVersion: string;
  readonly eventContractVersion: string;
  readonly capture: {
    /** Whether capture was explicitly opted into at bootstrap. */
    readonly enabled: boolean;
    readonly consent: ConsentState;
    /** Configuration and consent would permit discovery once an engine exists. */
    readonly eligible: boolean;
    /**
     * True only when discovery is actually attached. D01 attaches no discovery
     * engine, so this is always false; D02+ may set it while started.
     */
    readonly active: boolean;
  };
}

/**
 * Page-scoped SDK runtime foundation.
 *
 * Construct through `bootstrap()` in application code. Loading the SDK does not
 * create a runtime, read the DOM, register listeners, observe mutations or
 * contact the network.
 */
export class CueviaRuntime {
  readonly config: ResolvedCueviaConfig;
  readonly sdkVersion = SDK_VERSION;
  readonly eventContractVersion = EVENT_CONTRACT_VERSION;

  private document: Document | null;
  private onDestroyed: (() => void) | undefined;
  private readonly consentGate = new ConsentGate();
  private readonly policy: PrivacyPolicy;
  private currentState: RuntimeState = "idle";

  constructor(config: ResolvedCueviaConfig, document: Document | null, onDestroyed?: () => void) {
    this.config = config;
    this.document = document;
    this.onDestroyed = onDestroyed;
    this.policy = new ConsentPrivacyPolicy(this.consentGate, CAPTURE_CONSENT_SCOPE);
  }

  get state(): RuntimeState {
    return this.currentState;
  }

  get consent(): ConsentState {
    return this.consentGate.status(CAPTURE_CONSENT_SCOPE);
  }

  getStatus(): CueviaRuntimeStatus {
    const consent = this.consent;
    const eligible = this.config.capture.enabled && this.policy.isCaptureAllowed().allowed;
    return Object.freeze({
      state: this.currentState,
      sdkVersion: SDK_VERSION,
      eventContractVersion: EVENT_CONTRACT_VERSION,
      capture: Object.freeze({
        enabled: this.config.capture.enabled,
        consent,
        eligible,
        active: false,
      }),
    });
  }

  /**
   * Record the host's consent decision for the capture scope. Any status other
   * than `granted` stops an already-started runtime. Granting consent never
   * auto-starts capture; the host must call `start()` explicitly.
   */
  setConsent(status: ConsentStatus): ConsentState {
    assertConsentStatus(status);
    if (this.currentState === "destroyed") {
      return "unknown";
    }
    this.consentGate.set(CAPTURE_CONSENT_SCOPE, status);
    if (status !== "granted" && this.currentState === "started") {
      this.stop();
    }
    return this.consent;
  }

  /**
   * Enter the started lifecycle state once configuration, consent and a browser
   * document are all present. Safe to call repeatedly; no handlers are attached
   * twice. In D01 this deliberately performs no DOM discovery.
   */
  start(): StartResult {
    if (this.currentState === "destroyed") {
      return { started: false, reason: "destroyed" };
    }
    if (this.currentState === "started") {
      return { started: true, alreadyStarted: true };
    }
    if (!this.config.capture.enabled) {
      return { started: false, reason: "capture_disabled" };
    }
    const decision = this.policy.evaluate({ phase: "discovery" });
    if (!decision.allowed) {
      return { started: false, reason: "consent_required" };
    }
    if (!this.document) {
      return { started: false, reason: "no_document" };
    }
    this.currentState = "started";
    return { started: true, alreadyStarted: false };
  }

  /**
   * Teardown boundary. D01 has no observers, queued work or registry to clear;
   * D02+ must attach their cleanup here before the state becomes `stopped`.
   * Stopped runtimes can be started again after valid consent.
   */
  stop(): void {
    if (this.currentState === "destroyed" || this.currentState === "stopped") {
      return;
    }
    this.currentState = "stopped";
  }

  /**
   * Terminal teardown. Clears transient consent state, drops the document and
   * callback references, and releases the per-document bootstrap binding so a
   * fresh runtime may be created.
   */
  destroy(): void {
    if (this.currentState === "destroyed") {
      return;
    }
    this.stop();
    this.consentGate.clear();
    this.currentState = "destroyed";
    const notifyDestroyed = this.onDestroyed;
    this.document = null;
    this.onDestroyed = undefined;
    notifyDestroyed?.();
  }
}

/**
 * Internal factory for isolated runtimes (SSR, tests and non-browser hosts).
 * Application code should call the per-document `bootstrap()`.
 */
export function createCueviaRuntime(
  config?: CueviaConfig,
  document: Document | null = null,
  onDestroyed?: () => void,
): CueviaRuntime {
  return new CueviaRuntime(resolveCueviaConfig(config), document, onDestroyed);
}
