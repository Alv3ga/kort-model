/**
 * Compuerta de micrófono: nace cerrada y solo se abre en listening.
 * No hay captura si la sesión no está en push-to-talk.
 */
export function createMicrophoneGate() {
  let open = false;
  let openedAt = null;

  return {
    isOpen() {
      return open;
    },
    getOpenedAt() {
      return openedAt;
    },
    openForPushToTalk() {
      open = true;
      openedAt = Date.now();
      return true;
    },
    close() {
      open = false;
      openedAt = null;
      return true;
    },
    assertOpen() {
      if (!open) {
        const err = new Error("Micrófono apagado fuera de listening (fail-closed)");
        err.code = "VOICE_MIC_CLOSED";
        throw err;
      }
    },
    assertClosed() {
      if (open) {
        const err = new Error("El micrófono debe permanecer apagado fuera de listening");
        err.code = "VOICE_MIC_SHOULD_BE_CLOSED";
        throw err;
      }
    }
  };
}
