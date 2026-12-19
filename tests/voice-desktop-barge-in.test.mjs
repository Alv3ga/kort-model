import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVoiceDesktopBridge } from "../apps/desktop-windows/lib/voice-desktop-bridge.mjs";
import { createMicSession, stopMediaStreamTracks } from "../apps/desktop-windows/lib/mic-session.mjs";
import {
  createLocalVoiceConversation,
  createMockLocalSttAdapter,
  createMockLocalTtsAdapter,
  LOCAL_VOICE_STATE,
} from "../src/voice/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeTrack() {
  return {
    kind: "audio",
    enabled: true,
    readyState: "live",
    stop() {
      this.readyState = "ended";
      this.enabled = false;
    },
  };
}

function fakeStream() {
  const tracks = [fakeTrack(), fakeTrack()];
  return {
    tracks,
    getTracks() {
      return tracks;
    },
  };
}

test("producción del puente usa src/voice y fail-closed localOnly", () => {
  assert.throws(
    () => createVoiceDesktopBridge({ privacy: { localOnly: false } }),
    /localOnly/i,
  );
  assert.throws(
    () => createVoiceDesktopBridge({ privacy: { allowCloudAudio: true } }),
    /externos|fail-closed|nube/i,
  );
  const bridge = createVoiceDesktopBridge({ useMocks: true });
  assert.equal(bridge.localOnly, true);
  assert.equal(bridge.session.getPrivacy().localOnly, true);
  assert.equal(bridge.getMicStatus().micActive, false);
});

test("PTT abre y cierra el micrófono de la máquina local", async () => {
  const bridge = createVoiceDesktopBridge({ useMocks: true });
  assert.equal(bridge.pushToTalkStart(), true);
  assert.equal(bridge.session.getState(), LOCAL_VOICE_STATE.LISTENING);
  assert.equal(bridge.getMicStatus().micActive, true);
  const audio = new TextEncoder().encode("kort-mock:utt-mode-focus");
  const utter = await bridge.completeUtterance(audio, { alreadyListening: true, speak: false });
  assert.equal(utter.ok, true);
  assert.match(utter.text, /concentración/i);
  assert.equal(bridge.session.isMicrophoneOpen(), false);
  assert.equal(bridge.getMicStatus().micActive, false);
});

test("barge-in durante speaking corta TTS y no finge escucha", async () => {
  const bridge = createVoiceDesktopBridge({
    useMocks: true,
    tts: createMockLocalTtsAdapter({ holdMs: 400 }),
    stt: createMockLocalSttAdapter(),
  });
  bridge.pushToTalkStart();
  bridge.pushToTalkEnd(new TextEncoder().encode("kort-mock:utt-hola"));
  await bridge.session.transcribe();
  const speaking = bridge.speak("respuesta larga para interrumpir");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(bridge.session.getState(), LOCAL_VOICE_STATE.SPEAKING);
  assert.equal(bridge.session.isMicrophoneOpen(), false);
  const cut = bridge.bargeIn({ resume: "idle" });
  const spoken = await speaking;
  assert.equal(cut.ok, true);
  assert.equal(spoken.interrupted, true);
  assert.equal(bridge.session.getState(), LOCAL_VOICE_STATE.IDLE);
  assert.equal(bridge.getMicStatus().micActive, false);
});

test("cierre real de tracks de micrófono en PTT, cancelación, barge-in, cierre y error", async () => {
  const reasons = ["ptt_end", "ptt_cancel", "barge_in", "window_close", "error"];
  for (const reason of reasons) {
    const stream = fakeStream();
    const session = createMicSession({
      getUserMedia: async () => stream,
    });
    await session.acquire();
    assert.equal(session.isActive(), true);
    const released = session.release(reason);
    assert.equal(released.micActive, false);
    assert.equal(stream.tracks.every((track) => track.readyState === "ended"), true);
  }
  const leftover = fakeStream();
  const stopped = stopMediaStreamTracks(leftover);
  assert.equal(stopped.micActive, false);
  assert.equal(leftover.tracks.every((track) => track.readyState === "ended"), true);
});

test("renderer detiene tracks siempre y no inyecta mock de producción", async () => {
  const app = await readFile(path.join(repoRoot, "apps/desktop-windows/renderer/app.js"), "utf8");
  assert.match(app, /mediaStream\.getTracks\(\)\.forEach\(\(t\) => t\.stop\(\)\)/);
  assert.match(app, /stopMicTracksAlways\("ptt_end"\)/);
  assert.match(app, /stopMicTracksAlways\("ptt_cancel"\)/);
  assert.match(app, /stopMicTracksAlways\("barge_in"\)|reason: "barge_in"|barge_in/);
  assert.match(app, /stopMicTracksAlways\("window_close"\)/);
  assert.match(app, /stopMicTracksAlways\("error"\)/);
  assert.match(app, /micActive: lastMicActive/);
  assert.equal(app.includes("kort-mock:utt-founder-projects"), false);
  const main = await readFile(path.join(repoRoot, "apps/desktop-windows/electron/main-app.mjs"), "utf8");
  assert.match(main, /createVoiceDesktopBridge/);
  assert.match(main, /localOnly: true/);
  assert.equal(main.includes("useMocks: true"), false);
  const bridge = await readFile(path.join(repoRoot, "apps/desktop-windows/lib/voice-desktop-bridge.mjs"), "utf8");
  assert.match(bridge, /src\/voice\/index\.mjs/);
  assert.match(bridge, /createWindowsLocalSttAdapter/);
  assert.match(bridge, /createLocalVoiceConversation/);
  assert.equal(bridge.includes("createVoiceSession"), false);
});

test("backend Windows de producción no cae a mocks si faltan binarios", async () => {
  const bridge = createVoiceDesktopBridge({
    useMocks: false,
    windowsStt: {
      binaryPath: "",
      modelPath: "",
      accessImpl: async () => {
        throw new Error("ENOENT");
      },
    },
    windowsTts: {
      binaryPath: "",
      modelPath: "",
      accessImpl: async () => {
        throw new Error("ENOENT");
      },
    },
  });
  assert.equal(bridge.backend, "windows-local");
  bridge.pushToTalkStart();
  const utter = await bridge.completeUtterance(new Uint8Array([1, 2, 3]), { alreadyListening: true });
  assert.equal(utter.ok, false);
  assert.equal(utter.micActive, false);
  assert.equal(bridge.session.isMicrophoneOpen(), false);
});

test("sesión local de voz sigue fail-closed fuera de listening", () => {
  const session = createLocalVoiceConversation({
    stt: createMockLocalSttAdapter(),
    tts: createMockLocalTtsAdapter(),
  });
  assert.equal(session.canCaptureAudio(), false);
  assert.throws(() => session.captureLocalAudio(new Uint8Array([1])), /Captura denegada|listening/i);
});
