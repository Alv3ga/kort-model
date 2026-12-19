export {
  UIA_SOURCE,
  wrapUiaNode,
  wrapUiaTree,
  assertTreeIsUntrusted,
  createUiaReader,
  SYNTHETIC_UIA_FIXTURE,
} from "./uia-reader.mjs";
export { cloneFixtureTree } from "./uia-fixture.mjs";
export { extractPlainUiaIdentity } from "./uia-identity.mjs";
export {
  KORT_LIGHT,
  DEFAULT_OVERLAY_TTL_MS,
  STOP_BUDGET_MS,
  boundingRectangleToDip,
  computeOverlayAnnotation,
  overlayExpired,
} from "./overlay-geometry.mjs";
export { createGuideStopController } from "./stop-controller.mjs";
export {
  UIA_TEST_ALLOWLIST,
  createFixtureUiaActor,
  createAuthorizedUiaAction,
  assertScreenCannotAuthorize,
} from "./authorized-action.mjs";
export { createNativeUiaActor, SYNTHETIC_WINDOW_PS } from "./native-uia-actor.mjs";
export {
  POWERSHELL_RESERVED_VARIABLES,
  listDesktopGuidePowerShellScripts,
  findReservedPowerShellBindings,
} from "./powershell-reserved.mjs";
