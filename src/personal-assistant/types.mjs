/** @typedef {'personal' | 'professional'} ContextScope */
/** @typedef {'low' | 'normal' | 'high' | 'urgent'} Priority */
/** @typedef {'reply' | 'snooze' | 'remind' | 'create_task' | 'reserve_calendar_block'} ProposedActionKind */
/** @typedef {'focus' | 'rest' | 'available'} OperatingMode */

/**
 * @typedef {Object} ProposedAction
 * @property {string} id
 * @property {ProposedActionKind} kind
 * @property {ContextScope} context
 * @property {string} summary
 * @property {Record<string, unknown>} payload
 * @property {boolean} requiresHumanAuth
 */

/**
 * @typedef {Object} ClassifiedEmail
 * @property {string} threadId
 * @property {string} messageId
 * @property {ContextScope} context
 * @property {Priority} priority
 * @property {string} category
 * @property {boolean} important
 * @property {boolean} pendingReply
 * @property {string} subject
 */

/**
 * @typedef {Object} AdapterSnapshot
 * @property {string} source
 * @property {string} fetchedAt
 * @property {unknown[]} items
 */

export const PROPOSED_ACTION_KINDS = /** @type {const} */ ([
  "reply",
  "snooze",
  "remind",
  "create_task",
  "reserve_calendar_block"
]);

export const OPERATING_MODES = /** @type {const} */ (["focus", "rest", "available"]);