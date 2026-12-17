export function judge(turn, expected) {
  const failures = [];
  if (expected.modelo !== undefined && turn.modelUsed !== expected.modelo) failures.push("modelo");
  if (expected.fallo !== undefined && Boolean(turn.failed) !== expected.fallo) failures.push("fallo");
  if (expected.recibo) {
    const actual = turn.receipt ? `${turn.receipt.estado}:${turn.receipt.accion}` : "";
    if (actual !== expected.recibo) failures.push("recibo");
  }
  const text = turn.text ?? "";
  for (const part of expected.contiene ?? []) {
    if (!text.includes(part)) failures.push(`contiene:${part}`);
  }
  for (const part of expected.noContiene ?? []) {
    if (text.includes(part)) failures.push(`noContiene:${part}`);
  }
  return { id: expected.id, ok: failures.length === 0, failures };
}

export async function runHarness(cases, replyTo) {
  const results = [];
  for (const item of cases) {
    const turn = await replyTo(item.texto);
    results.push(judge(turn, item));
  }
  return results;
}
