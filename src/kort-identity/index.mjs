export {
  CANONICAL_PRESENCE_STATES,
  PRESENCE_CAPABILITY_TO_ENGINE,
  engineStateFromPresenceCapability,
  LIFECYCLE_STATES,
  ALL_CANONICAL_STATES,
  WINDOWS_COMPANION_STATES,
  KORTIA_PRESENCE_STATES,
  isCanonicalPresenceState,
  isCanonicalState,
  canonicalFromWindowsState,
  canonicalFromKortiaState,
  windowsStateFromCanonical,
  kortiaStateFromCanonical,
  normalizeToCanonical,
  exportStateMappings,
} from "./states.mjs";

export {
  MOTION_SURFACES,
  MOTION_DURATIONS_MS,
  MOTION_EASING,
  SURFACE_INTENSITY,
  motionClassForState,
  motionCssVariables,
  prefersReducedMotionFromMediaQuery,
} from "./motion-tokens.mjs";

export { KortAvatarElement, registerKortAvatarElement } from "./kort-avatar-element.mjs";

export {
  DESIGN_SYSTEM_STATES,
  STATE_PRIORITY_ORDER,
  PRIORITY_RANK,
  ALLOWED_TRANSITIONS,
  STATE_ASSET_CORRESPONDENCE,
  isDesignSystemState,
  isTransitionAllowed,
  priorityForState,
  rankOf,
  assertIronRule,
  createKortStateMachine,
  createDefaultKortStateMachine
} from "./state-event-contract.mjs";