export {
  COMPANION_STATES,
  VISUAL_IDENTITY_PENDING,
  DEFAULT_HOME_ANCHOR,
  DEFAULT_COMPANION_SIZE,
} from "./constants.mjs";
export {
  VALID_TRANSITIONS,
  INVALID_TRANSITION_EXAMPLES,
  isValidTransition,
  listValidTargets,
} from "./transitions.mjs";
export {
  homePositionForAnchor,
  clampPositionToWorkArea,
  resolveMonitorWorkArea,
  createPositionManager,
} from "./position.mjs";
export { BUBBLE_KINDS, createBubblePolicy } from "./bubbles.mjs";
export {
  NOTIFICATION_PRIORITIES,
  createProactiveNotificationQueue,
  mapHarnessEventToNotification,
} from "./notifications.mjs";
export { createDesktopCompanion } from "./companion.mjs";