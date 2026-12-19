import { extractUntrustedText, isUntrustedData } from "../personal-assistant/security/untrusted-data.mjs";

/**
 * Identidad operativa extraída solo después de envolver UIA.
 * El texto plano no autoriza acciones; solo compara TOCTOU.
 */
export function extractPlainUiaIdentity(node) {
  const read = (field) => {
    const value = node?.[field];
    if (isUntrustedData(value)) return extractUntrustedText(value);
    if (typeof value === "string") return value;
    return "";
  };
  return {
    processName: read("processName"),
    windowTitle: read("windowTitle"),
    automationId: read("automationId"),
    controlType: read("controlType"),
    name: read("name"),
    boundingRectangle: node?.boundingRectangle ?? { x: 0, y: 0, width: 0, height: 0 },
  };
}
