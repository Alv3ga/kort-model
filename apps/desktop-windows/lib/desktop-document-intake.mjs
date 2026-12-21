import path from "node:path";
import { importKort } from "./kort-runtime-resolver.mjs";

const { analyzeDocumentContent } = await importKort("src/intelligence/document-intelligence.mjs");
const { assertSafeExtension, resolveAllowlistedPath } = await importKort("src/rag/path-security.mjs");
const { extractDocumentText } = await importKort("src/rag/text-extract.mjs");

/**
 * Conecta el drop/adjunto documental de Kort Desktop con el extractor real
 * `document-intelligence.mjs`, validando seguridad de rutas (fail-closed)
 * y sin ejecutar jamás efectos secundarios externos.
 */
export async function intakeDesktopDocument(meta = {}, { authorizedRoots = [] } = {}) {
  const filename =
    typeof meta?.name === "string" && meta.name.trim()
      ? path.basename(meta.name.trim())
      : typeof meta?.path === "string" && meta.path.trim()
        ? path.basename(meta.path.trim())
        : "documento.txt";

  let text = "";
  let sourceMode = "metadata_only";
  let resolvedPath = null;

  if (typeof meta?.path === "string" && meta.path.trim()) {
    if (!Array.isArray(authorizedRoots) || authorizedRoots.length === 0) {
      return {
        ok: false,
        analyzed: false,
        name: filename,
        reason: "NO_AUTHORIZED_ROOTS",
        externalSideEffects: false
      };
    }
    try {
      const resolved = await resolveAllowlistedPath(meta.path, authorizedRoots);
      assertSafeExtension(resolved.absolute);
      const extractedDoc = await extractDocumentText(resolved.absolute);
      text = typeof extractedDoc === "string" ? extractedDoc : String(extractedDoc?.text ?? "");
      resolvedPath = resolved.absolute;
      sourceMode = "allowlisted_file";
    } catch (err) {
      return {
        ok: false,
        analyzed: false,
        name: filename,
        reason: err?.message ?? "PATH_SECURITY_REJECTED",
        externalSideEffects: false
      };
    }
  } else if (typeof meta?.textContent === "string" && meta.textContent.trim()) {
    text = meta.textContent;
    sourceMode = "inline_text";
  }

  const analysis = analyzeDocumentContent({ text, filename });
  return {
    ok: true,
    analyzed: true,
    name: filename,
    sourceMode,
    resolvedPath,
    docType: analysis.docType,
    warnings: analysis.warnings,
    injectionDetected: analysis.injectionDetected,
    extracted: analysis.extracted,
    untrustedEnvelope: analysis.untrustedEnvelope,
    untrusted: true,
    externalSideEffects: false
  };
}
