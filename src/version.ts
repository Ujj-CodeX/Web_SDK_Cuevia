/**
 * SDK package version. A unit test keeps this aligned with package.json so the
 * runtime-reported version (future `context.sdk_version`) cannot drift silently.
 */
export const SDK_VERSION = "0.1.0" as const;

/**
 * Version of the existing public event batch contract.
 *
 * Module 01 DOM Discovery never constructs analytics events. This constant is
 * exported so the eventual SDK event builder can bind to v1.1 without changing
 * the contract established by the platform.
 */
export const EVENT_CONTRACT_VERSION = "1.1" as const;
