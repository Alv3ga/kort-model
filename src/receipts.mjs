const STATES = new Set(["solicitada", "confirmada", "fallida"]);

export function createReceipt({ id, accion, estado = "solicitada", recuerdoId = null, detalle, fecha }) {
  if (!STATES.has(estado)) throw new Error("Estado de recibo no válido");
  if (typeof accion !== "string" || !accion) throw new Error("Falta la acción");
  return { id, accion, estado, recuerdoId, detalle, fecha };
}

export function transitionReceipt(receipt, estado, patch = {}) {
  if (!STATES.has(estado)) throw new Error("Estado de recibo no válido");
  if (receipt.estado === "fallida" && estado === "confirmada") {
    throw new Error("Un recibo fallido no puede confirmarse");
  }
  const noTool = new Set(["avisar", "correo", "proponer", "delegar"]);
  if (noTool.has(receipt.accion) && estado === "confirmada") {
    throw new Error("Una acción sin herramienta no puede confirmarse");
  }
  return { ...receipt, ...patch, estado };
}
