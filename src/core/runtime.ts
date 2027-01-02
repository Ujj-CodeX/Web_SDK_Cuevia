import {
  resolveCueviaConfig,
  type CueviaConfig,
  type ResolvedCueviaConfig,
} from "../config/config";
import { DiscoveryPipeline } from "../discovery/discovery-pipeline";
import { BoundedDomScanner } from "../discovery/dom-scanner";
import { DomMutationHandler } from "../discovery/dom-mutation-handler";
import { LiveDomRegistry } from "../discovery/live-registry";
import { StructuralCandidateGrouper } from "../discovery/structural-candidate-grouper";
import { StructuralCandidateSelector } from "../discovery/structural-candidate-selector";
import { SafeStructuralContextExtractor } from "../discovery/structural-context-extractor";
import type { ElementRecord } from "../discovery/types";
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
 * valid configuration and consent grant; in `started` the discovery engine is
 * attached and `capture.active` is true.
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
    /** Configuration and consent would permit discovery once a runtime can start. */
    readonly eligible: boolean;
    /** True only while the discovery engine is actually attached and running. */
    readonly active: boolean;
  };
}

interface DiscoverySession {
  readonly pageInstanceId: string;
  readonly abortController: AbortController;
  readonly registry: LiveDomRegistry;
  readonly pipeline: DiscoveryPipeline;
  readonly mutationHandler: DomMutationHandler;
  readonly inFlightLookups: WeakMap<Element, Promise<ElementRecord | null>>;
}

/**
 * Page-scoped SDK runtime.
 *
 * Construct through `bootstrap()` in application code. Loading the SDK does not
 * create a runtime, read the DOM, register listeners, observe mutations or
 * contact the network. Discovery attaches only after an explicit `start()`
 * with valid configuration, consent and a document.
 */
export class CueviaRuntime {
  readonly config: ResolvedCueviaConfig;
  readonly sdkVersion = SDK_VERSION;
  readonly eventContractVersion = EVENT_CONTRACT_VERSION;

  private document: Document | null;
  private onDestroyed: (() => void) | undefined;
  private readonly consentGate = new ConsentGate();
  private readonly policy: PrivacyPolicy;
  private readonly registry = new LiveDomRegistry();
  private discoverySession: DiscoverySession | null = null;
  private pageCounter = 0;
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
    const active = this.currentState === "started" && this.discoverySession !== null;
    return Object.freeze({
      state: this.currentState,
      sdkVersion: SDK_VERSION,
      eventContractVersion: EVENT_CONTRACT_VERSION,
      capture: Object.freeze({
        enabled: this.config.capture.enabled,
        consent,
        eligible,
        active,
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
   * Attach discovery and enter the started lifecycle once configuration,
   * consent and a browser document are all present. Safe to call repeatedly;
   * the discovery engine and mutation observer attach once.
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

    const session = this.createSession(this.document);
    this.discoverySession = session;
    this.currentState = "started";
    return { started: true, alreadyStarted: false };
  }

  /**
   * On-demand discovery for a permitted interaction target. Returns the
   * registered record when the runtime is started and the target is a
   * candidate; concurrent lookups for the same target share one operation and
   * resolve to the same record.
   */
  discoverTarget(target: Element): Promise<ElementRecord | null> {
    const session = this.discoverySession;
    if (this.currentState !== "started" || session === null) {
      return Promise.resolve(null);
    }
    const existing = session.inFlightLookups.get(target);
    if (existing !== undefined) {
      return existing;
    }

    const lookup = session.pipeline
      .discoverTarget({
        target,
        pageInstanceId: session.pageInstanceId,
        signal: session.abortController.signal,
      })
      .then((record) => {
        if (session.abortController.signal.aborted) {
          return null;
        }
        return record;
      })
      .finally(() => {
        session.inFlightLookups.delete(target);
      });

    session.inFlightLookups.set(target, lookup);
    return lookup;
  }

  /**
   * Teardown boundary: disconnect mutation observation, cancel queued and
   * in-flight work, and clear the registry (notifying consumers). Stopped
   * runtimes can be started again after valid consent.
   */
  stop(): void {
    if (this.currentState === "destroyed" || this.currentState === "stopped") {
      return;
    }
    this.teardownSession();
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

  private createSession(doc: Document): DiscoverySession {
    this.pageCounter += 1;
    const pageInstanceId = `page-${this.pageCounter}`;
    const registry = this.registry;
    const scanner = new BoundedDomScanner(this.policy);
    const selector = new StructuralCandidateSelector(this.policy);
    const grouper = new StructuralCandidateGrouper();
    const contextExtractor = new SafeStructuralContextExtractor();
    const pipeline = new DiscoveryPipeline({
      policy: this.policy,
      scanner,
      selector,
      grouper,
      contextExtractor,
      registry,
    });
    const mutationHandler = new DomMutationHandler({
      pipeline,
      registry,
      policy: this.policy,
      selector,
      pageInstanceId,
    });
    const abortController = new AbortController();
    const session: DiscoverySession = {
      pageInstanceId,
      abortController,
      registry,
      pipeline,
      mutationHandler,
      inFlightLookups: new WeakMap(),
    };

    // Subscribe to mutations before starting the bounded initial scan so
    // changes during the scan are queued and reconciled without duplicates.
    mutationHandler.start(doc);
    void pipeline
      .discoverScope({
        root: doc,
        pageInstanceId,
        signal: abortController.signal,
      })
      .catch(() => undefined);

    return session;
  }

  private teardownSession(): void {
    const session = this.discoverySession;
    if (session === null) {
      return;
    }
    this.discoverySession = null;
    session.mutationHandler.stop();
    session.abortController.abort();
    session.registry.stop();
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
