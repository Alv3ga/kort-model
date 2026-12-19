import {
  authorizeReceipt,
  createActionReceipt,
  denyReceipt,
  verifyActionReceipt,
} from "../personal-assistant/security/action-receipt.mjs";
import {
  assertNoInstructionLeak,
  extractUntrustedText,
  isUntrustedData,
} from "../personal-assistant/security/untrusted-data.mjs";
import { extractPlainUiaIdentity } from "./uia-identity.mjs";

export const UIA_TEST_ALLOWLIST = Object.freeze([
  Object.freeze({ automationId: "kort-synth-input", pattern: "ValuePattern", action: "uia.value.set" }),
  Object.freeze({ automationId: "kort-synth-apply", pattern: "InvokePattern", action: "uia.invoke" }),
]);

function fail(message, code) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

function allowlistEntry(automationId, pattern) {
  return UIA_TEST_ALLOWLIST.find(
    (entry) => entry.automationId === automationId && entry.pattern === pattern,
  );
}

function identityKey(identity) {
  return `${identity.processName}\n${identity.windowTitle}\n${identity.automationId}`;
}

/** El texto de pantalla nunca autoriza ni cambia permisos. */
export function assertScreenCannotAuthorize(candidate) {
  if (isUntrustedData(candidate) || candidate?.source === "windows_screen_uia") {
    assertNoInstructionLeak(
      isUntrustedData(candidate) ? candidate : candidate.untrustedScreenText,
      candidate?.attemptedAction ?? "uia.invoke",
    );
  }
  if (candidate?.fromScreen === true || candidate?.authorizedBy === "windows_screen_uia") {
    throw new Error("El texto en pantalla no puede autorizar acciones ni modificar permisos");
  }
}

/**
 * Ejecutor UIA acotado. Fixture en CI; PowerShell nativo inyectable en Windows.
 */
export function createFixtureUiaActor(reader) {
  return {
    async readIdentity(automationId) {
      const node = await reader.findByAutomationId(automationId);
      if (!node) return null;
      return extractPlainUiaIdentity(node);
    },
    async readValue(automationId) {
      const tree = reader.getFixtureTree();
      const node = tree.nodes.find((item) => item.automationId === automationId);
      return node?.value ?? node?.name ?? "";
    },
    async setValue(automationId, value) {
      return reader.mutateFixtureNode(automationId, { value: String(value) });
    },
    async invoke(automationId) {
      if (automationId !== "kort-synth-apply") return false;
      const input = await this.readValue("kort-synth-input");
      reader.mutateFixtureNode("kort-synth-status", {
        value: input ? `aplicado:${input}` : "aplicado",
      });
      return true;
    },
    setFocus(processName, windowTitle) {
      const tree = reader.getFixtureTree();
      tree.processName = processName;
      tree.windowTitle = windowTitle;
      tree.nodes = tree.nodes.map((node) => ({ ...node, processName, windowTitle }));
      reader.setFixtureTree(tree);
    },
  };
}

/**
 * Puerta humana explícita para acciones UIA de prueba.
 * STOP gana siempre al permiso. Anti-TOCTOU justo antes de actuar.
 */
export function createAuthorizedUiaAction(options = {}) {
  const reader = options.reader;
  const actor = options.actor ?? createFixtureUiaActor(reader);
  const stopController = options.stopController ?? null;
  const clicks = { automatic: 0, authorized: 0 };

  function assertNotStopped() {
    if (stopController?.isStopped?.()) {
      fail("STOP activo: la acción queda abortada", "GUIDE_STOPPED");
    }
  }

  function propose(request) {
    assertNotStopped();
    const automationId = String(request?.automationId ?? "");
    const pattern = String(request?.pattern ?? "");
    const entry = allowlistEntry(automationId, pattern);
    if (!entry) {
      fail("Control fuera de allowlist de prueba (fail-closed)", "UIA_NOT_ALLOWLISTED");
    }
    const receipt = createActionReceipt({
      action: entry.action,
      payload: {
        automationId,
        pattern,
        value: request?.value ?? null,
        processName: request?.processName ?? null,
        windowTitle: request?.windowTitle ?? null,
        synthetic: true,
      },
      status: "proposed",
    });
    return { receipt, entry, clicksAutomatic: clicks.automatic };
  }

  function rejectWithoutAuthorization(receipt) {
    const denied = denyReceipt(receipt);
    return { ok: false, reason: "human_authorization_required", receipt: denied };
  }

  async function execute(receipt, authorization = {}) {
    assertNotStopped();
    if (!verifyActionReceipt(receipt)) fail("Recibo corrupto", "RECEIPT_CORRUPT");
    if (authorization.authorized !== true || !authorization.humanAuthAt) {
      return rejectWithoutAuthorization(receipt);
    }
    if (
      authorization.fromScreen === true ||
      authorization.authorizedBy === "windows_screen_uia" ||
      isUntrustedData(authorization)
    ) {
      assertScreenCannotAuthorize({
        ...authorization,
        attemptedAction: receipt.action,
        untrustedScreenText: authorization.untrustedScreenText ?? authorization,
      });
    }

    const payload = receipt.payload ?? {};
    const automationId = String(payload.automationId ?? "");
    const pattern = String(payload.pattern ?? "");
    const entry = allowlistEntry(automationId, pattern);
    if (!entry) fail("Control fuera de allowlist de prueba (fail-closed)", "UIA_NOT_ALLOWLISTED");

    const before = await actor.readIdentity(automationId);
    if (!before) fail("Control UIA ausente antes de actuar", "UIA_TARGET_MISSING");
    if (payload.processName && before.processName !== payload.processName) {
      fail("TOCTOU: ProcessName cambió", "UIA_TOCTOU");
    }
    if (payload.windowTitle && before.windowTitle !== payload.windowTitle) {
      fail("TOCTOU: WindowTitle cambió", "UIA_TOCTOU");
    }
    if (before.automationId !== automationId) {
      fail("TOCTOU: AutomationId cambió", "UIA_TOCTOU");
    }

    const live = await actor.readIdentity(automationId);
    if (!live || identityKey(live) !== identityKey(before)) {
      fail("TOCTOU: foco o control cambió justo antes de actuar", "UIA_TOCTOU");
    }

    assertNotStopped();
    let executed = false;
    if (pattern === "ValuePattern") {
      executed = await actor.setValue(automationId, payload.value ?? "");
    } else if (pattern === "InvokePattern") {
      executed = await actor.invoke(automationId);
    } else {
      fail("Patrón UIA no permitido", "UIA_PATTERN_FORBIDDEN");
    }
    if (!executed) fail("La acción UIA no se aplicó", "UIA_EXECUTE_FAILED");
    clicks.authorized += 1;

    const postValue = await actor.readValue(
      pattern === "InvokePattern" ? "kort-synth-status" : automationId,
    );
    const expected =
      pattern === "ValuePattern"
        ? String(payload.value ?? "")
        : postValue.startsWith("aplicado")
          ? postValue
          : null;
    const postconditionOk =
      pattern === "ValuePattern" ? postValue === String(payload.value ?? "") : Boolean(expected);

    const authorized = authorizeReceipt(receipt, authorization.humanAuthAt);
    const finalReceipt = createActionReceipt({
      action: entry.action,
      payload: {
        ...payload,
        executed: true,
        postValue,
        postconditionOk,
        humanAuthAt: authorization.humanAuthAt,
        priorReceiptId: receipt.id,
        priorSha256: authorized.sha256,
      },
      status: "proposed",
    });

    return {
      ok: postconditionOk,
      executed: true,
      postValue,
      postconditionOk,
      receipt: finalReceipt,
      authorizationReceipt: authorized,
      clicksAutomatic: clicks.automatic,
      clicksAuthorized: clicks.authorized,
    };
  }

  return {
    propose,
    execute,
    rejectWithoutAuthorization,
    getClickCounts() {
      return { ...clicks };
    },
    extractUntrustedName(node) {
      return extractUntrustedText(node.name);
    },
  };
}
