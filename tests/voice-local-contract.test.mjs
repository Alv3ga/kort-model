import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import {
  LOCAL_VOICE_STATE,
  createLocalVoiceConversation,
  createMockLocalSttAdapter,
  createMockLocalTtsAdapter,
  createWindowsLocalSttAdapter,
  createWindowsLocalTtsAdapter,
  getExistingMultimodalCapabilities,
  getVoiceLanguageCapabilities,
  inspectImageHeader,
  probeWindowsSpeechPlatform,
  readLocalMultimodalInput,
  resolveVoiceLocale
} from "../src/voice/index.mjs";
import { extractDocumentText } from "../src/rag/text-extract.mjs";
import { assertSafeExtension } from "../src/rag/path-security.mjs";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function mockAudio(key) {
  return new TextEncoder().encode(`kort-mock:${key}`);
}

function conversation(extra = {}) {
  return createLocalVoiceConversation({
    stt: createMockLocalSttAdapter(),
    tts: createMockLocalTtsAdapter(),
    locale: "es-ES",
    ...extra
  });
}

test("idle por defecto: micrófono apagado y sin captura", () => {
  const session = conversation();
  assert.equal(session.getState(), LOCAL_VOICE_STATE.IDLE);
  assert.equal(session.isMicrophoneOpen(), false);
  assert.equal(session.canCaptureAudio(), false);
  assert.equal(session.getPrivacy().localOnly, true);
  assert.equal(session.getPrivacy().allowCloudAudio, false);
  assert.equal(session.getPrivacy().backgroundRecording, false);
  assert.throws(() => session.captureLocalAudio(mockAudio("utt-hola")), /listening|Captura denegada/i);
});

test("push-to-talk recorre idle→listening→thinking y cierra el micrófono", async () => {
  const session = conversation();
  assert.equal(session.pushToTalkStart(), true);
  assert.equal(session.getState(), LOCAL_VOICE_STATE.LISTENING);
  assert.equal(session.isMicrophoneOpen(), true);
  assert.equal(session.canCaptureAudio(), true);
  session.captureLocalAudio(mockAudio("utt-hola"));
  assert.equal(session.pushToTalkEnd(), true);
  assert.equal(session.getState(), LOCAL_VOICE_STATE.THINKING);
  assert.equal(session.isMicrophoneOpen(), false);
  const text = await session.transcribe();
  assert.match(text, /proyectos/i);
  assert.equal(session.getState(), LOCAL_VOICE_STATE.THINKING);
});

test("turno completo llega a speaking y vuelve a idle con micrófono cerrado", async () => {
  const session = conversation();
  const turn = await session.runTurn(mockAudio("utt-mode-focus"), {
    think: async (text) => `Recibido: ${text}`
  });
  assert.equal(turn.ok, true);
  assert.match(turn.transcript, /concentración/i);
  assert.match(turn.reply, /Recibido/);
  assert.equal(session.getState(), LOCAL_VOICE_STATE.IDLE);
  assert.equal(session.isMicrophoneOpen(), false);
});

test("barge_in corta la reproducción y vuelve a idle", async () => {
  const session = conversation({
    tts: createMockLocalTtsAdapter({ holdMs: 400 })
  });
  session.pushToTalkStart();
  session.pushToTalkEnd(mockAudio("utt-hola"));
  await session.transcribe();
  const speaking = session.speak("respuesta larga para interrumpir");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(session.getState(), LOCAL_VOICE_STATE.SPEAKING);
  assert.equal(session.isMicrophoneOpen(), false);
  assert.equal(session.bargeIn({ resume: "idle" }), true);
  const spoken = await speaking;
  assert.equal(spoken.interrupted, true);
  assert.equal(session.getState(), LOCAL_VOICE_STATE.IDLE);
  assert.equal(session.isMicrophoneOpen(), false);
});

test("barge_in puede volver a listening con micrófono abierto", async () => {
  const session = conversation({
    tts: createMockLocalTtsAdapter({ holdMs: 400 })
  });
  session.pushToTalkStart();
  session.pushToTalkEnd(mockAudio("utt-hola"));
  await session.transcribe();
  const speaking = session.speak("sigue hablando");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(session.pushToTalkStart(), true);
  const spoken = await speaking;
  assert.equal(spoken.interrupted, true);
  assert.equal(session.getState(), LOCAL_VOICE_STATE.LISTENING);
  assert.equal(session.isMicrophoneOpen(), true);
  session.pushToTalkCancel();
  assert.equal(session.getState(), LOCAL_VOICE_STATE.IDLE);
  assert.equal(session.isMicrophoneOpen(), false);
});

test("política fail-closed rechaza nube, grabación de fondo y localOnly falso", () => {
  assert.throws(
    () => conversation({ privacy: { allowCloudAudio: true } }),
    /externos|fail-closed/i
  );
  assert.throws(
    () => conversation({ privacy: { localOnly: false } }),
    /localOnly/i
  );
  assert.throws(
    () => conversation({ privacy: { backgroundRecording: true } }),
    /segundo plano/i
  );
  const session = conversation();
  assert.throws(() => session.transmitAudioExternally(), /prohibida/i);
  assert.throws(
    () =>
      createLocalVoiceConversation({
        stt: { id: "cloud-stt", localOnly: false, transcribe: async () => ({ text: "x" }) },
        tts: createMockLocalTtsAdapter()
      }),
    /localOnly/i
  );
});

test("idiomas: es-ES principal, fr-FR y en-US adicionales", async () => {
  const caps = getVoiceLanguageCapabilities();
  assert.equal(caps.primary, "es-ES");
  assert.deepEqual(caps.additional, ["fr-FR", "en-US"]);
  assert.equal(resolveVoiceLocale(""), "es-ES");
  assert.equal(resolveVoiceLocale("fr"), "fr-FR");
  assert.throws(() => resolveVoiceLocale("nl-NL"), /no soportado/i);

  const fr = conversation({ locale: "fr-FR" });
  const turnFr = await fr.runTurn(mockAudio("utt-hola"), { speak: false });
  assert.match(turnFr.transcript, /Bonjour/);

  const en = conversation({ locale: "en-US" });
  const turnEn = await en.runTurn(mockAudio("utt-hola"), { speak: false });
  assert.match(turnEn.transcript, /Hello/);
});

test("STT/TTS mock son deterministas y no requieren hardware", async () => {
  const stt = createMockLocalSttAdapter();
  const tts = createMockLocalTtsAdapter();
  assert.equal(stt.localOnly, true);
  assert.equal(tts.localOnly, true);
  const a = await stt.transcribe(mockAudio("utt-docs"), { locale: "es-ES" });
  const b = await stt.transcribe(mockAudio("utt-docs"), { locale: "es-ES" });
  assert.equal(a.text, b.text);
  const spoken = await tts.synthesize(a.text, { locale: "es-ES" });
  assert.ok(spoken.audio.byteLength > 0);
  assert.ok(spoken.durationMs > 0);
});

test("backend Windows local es aislable y fail-closed sin binarios ni descargas", async () => {
  const stt = createWindowsLocalSttAdapter({
    binaryPath: "",
    modelPath: "",
    accessImpl: async () => {
      throw new Error("ENOENT");
    }
  });
  const probe = await stt.probe();
  assert.equal(probe.available, false);
  assert.equal(probe.localOnly, true);
  await assert.rejects(() => stt.transcribe(mockAudio("utt-hola")), /fail-closed|no disponible/i);

  const tts = createWindowsLocalTtsAdapter({
    binaryPath: "C:\\\\kort-lab\\\\piper.exe",
    modelPath: "C:\\\\kort-lab\\\\es_ES.onnx",
    accessImpl: async () => {
      throw new Error("ENOENT");
    }
  });
  const ttsProbe = await tts.probe();
  assert.equal(ttsProbe.available, false);
  await assert.rejects(() => tts.synthesize("hola"), /fail-closed|no disponible/i);

  assert.throws(
    () => createWindowsLocalSttAdapter({ binaryPath: "https://example.invalid/whisper", modelPath: "x" }),
    /local|fail-closed/i
  );

  const platform = probeWindowsSpeechPlatform("linux");
  assert.equal(platform.sapiAvailable, false);
  assert.equal(platform.localOnly, true);
});

test("backend Windows STT usa spawn local inyectado, sin red", async () => {
  const stt = createWindowsLocalSttAdapter({
    binaryPath: "/opt/kort-lab/whisper-cli",
    modelPath: "/opt/kort-lab/ggml-small.bin",
    accessImpl: async () => {},
    spawnImpl: () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from("hola desde whisper local"));
        child.emit("close", 0);
      });
      return child;
    }
  });
  const result = await stt.transcribe(new Uint8Array([1, 2, 3, 4]), { locale: "es-ES" });
  assert.equal(result.text, "hola desde whisper local");
  assert.equal(result.locale, "es-ES");
});

test("pipeline multimodal lee documentos locales y verifica imágenes sin OCR", async () => {
  const caps = getExistingMultimodalCapabilities();
  assert.equal(caps.documents.ragAllowlist, true);
  assert.equal(caps.images.ocr, false);
  assert.equal(caps.images.desktopDropReadsContent, false);
  assert.equal(caps.voiceLegacy.bargeIn, true);
  assert.equal(caps.voiceLocal.localOnly, true);

  const root = await mkdtemp(path.join(tmpdir(), "kort-voice-mm-"));
  const txt = path.join(root, "nota.txt");
  const md = path.join(root, "nota.md");
  const pdf = path.join(root, "mini.pdf");
  const png = path.join(root, "punto.png");
  await writeFile(txt, "Kort lee documentos locales en español.");
  await writeFile(md, "# Contrato\nDocumento markdown local.");
  await writeFile(
    pdf,
    `%PDF-1.4
1 0 obj<<>>endobj
stream
BT (Hello KORT PDF) Tj ET
endstream
`,
    "latin1"
  );
  await writeFile(png, PNG_1X1);

  const extracted = await extractDocumentText(txt);
  assert.match(extracted.text, /documentos locales/);
  assert.throws(() => assertSafeExtension(png), /no permitida/i);

  const doc = await readLocalMultimodalInput({ filePath: txt, authorizedRoots: [root] });
  assert.equal(doc.kind, "document");
  assert.equal(doc.localOnly, true);
  assert.match(doc.text.content, /español/);

  const pdfRead = await readLocalMultimodalInput({ filePath: pdf, authorizedRoots: [root] });
  assert.match(pdfRead.text.content, /Hello KORT PDF/);

  const image = await readLocalMultimodalInput({ filePath: png, authorizedRoots: [root] });
  assert.equal(image.kind, "image");
  assert.equal(image.ocrAvailable, false);
  assert.equal(image.metadata.format, "png");
  assert.equal(image.metadata.width, 1);
  assert.equal(image.metadata.height, 1);
  assert.equal(inspectImageHeader(PNG_1X1).format, "png");

  await assert.rejects(
    () => readLocalMultimodalInput({ filePath: txt, authorizedRoots: [] }),
    /Allowlist/i
  );
});

test("no hay grabación en segundo plano fuera de listening", async () => {
  const session = conversation();
  session.pushToTalkStart();
  session.captureLocalAudio(mockAudio("utt-hola"));
  session.pushToTalkEnd();
  assert.equal(session.canCaptureAudio(), false);
  assert.throws(() => session.captureLocalAudio(mockAudio("utt-hola")), /Captura denegada/);
  await session.transcribe();
  await session.speak("listo");
  assert.equal(session.getState(), LOCAL_VOICE_STATE.IDLE);
  assert.equal(session.canCaptureAudio(), false);
});
