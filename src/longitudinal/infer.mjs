function currentFact(entries, subject) {
  return entries.find(
    (item) =>
      item.estado === "activo" &&
      item.kind === "fact" &&
      item.subject === subject &&
      !item.validTo
  );
}

/**
 * Inferencias conservadoras a partir de hechos ya registrados.
 * Nunca se presentan como hechos declarados.
 */
export function deriveInferences(entries, events) {
  const inferences = [];
  const job = currentFact(entries, "empleo.empleador");
  const city = currentFact(entries, "residencia.ciudad");
  const housing = currentFact(entries, "vivienda.regimen");
  const child = currentFact(entries, "familia.descendencia");
  const income = currentFact(entries, "economia.ingresos");
  const tax = currentFact(entries, "economia.regimen_fiscal");

  const jobEvent = [...events].reverse().find((item) => item.type === "cambio_laboral");
  const moveEvent = [...events].reverse().find((item) => item.type === "mudanza");
  if (job && city && jobEvent && moveEvent && jobEvent.at <= moveEvent.at) {
    inferences.push({
      kind: "inference",
      topic: "residencia",
      subject: "relacion.trabajo_residencia",
      value: `la mudanza a ${city.value} queda relacionada con el cambio laboral a ${job.value}`,
      confidence: 0.64,
      basedOn: [job.id, city.id, jobEvent.id, moveEvent.id]
    });
  }

  if (housing && /propiedad/i.test(housing.value) && city) {
    inferences.push({
      kind: "inference",
      topic: "vivienda",
      subject: "relacion.vivienda_residencia",
      value: `la residencia en ${city.value} pasa a apoyarse en vivienda en propiedad`,
      confidence: 0.66,
      basedOn: [housing.id, city.id]
    });
  }

  if (child) {
    inferences.push({
      kind: "inference",
      topic: "familia",
      subject: "relacion.familia_obligacion",
      value: `el nacimiento de ${child.value} añade una obligación familiar de cuidado`,
      confidence: 0.7,
      basedOn: [child.id]
    });
  }

  if (income && tax) {
    inferences.push({
      kind: "inference",
      topic: "economia",
      subject: "relacion.economia_fiscal",
      value: "el cambio de ingresos queda relacionado con el régimen fiscal declarado",
      confidence: 0.6,
      basedOn: [income.id, tax.id]
    });
  }

  return inferences;
}

export function relateEvents(events) {
  const relations = [];
  const ordered = events.slice().sort((a, b) => a.at.localeCompare(b.at));
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const from = ordered[i];
      const to = ordered[j];
      const pair = `${from.type}->${to.type}`;
      let kind = null;
      let note = "";
      if (pair === "cambio_laboral->mudanza") {
        kind = "precede";
        note = "El cambio laboral precede a la mudanza.";
      } else if (pair === "mudanza->adquisicion_vivienda") {
        kind = "precede";
        note = "La mudanza precede a la adquisición de vivienda.";
      } else if (pair === "cambio_laboral->adquisicion_vivienda") {
        kind = "precede";
        note = "El cambio laboral precede a la compra de vivienda.";
      } else if (pair === "adquisicion_vivienda->cambio_economico") {
        kind = "precede";
        note = "La compra de vivienda precede al cambio económico registrado.";
      } else if (pair === "nacimiento->obligacion") {
        kind = "precede";
        note = "El nacimiento precede a una obligación declarada.";
      } else if (pair === "cambio_economico->obligacion") {
        kind = "precede";
        note = "El cambio económico precede a la obligación fiscal o declarada.";
      } else if (pair === "cambio_laboral->cambio_economico") {
        kind = "precede";
        note = "El cambio laboral precede al cambio económico.";
      } else if (from.type === "objetivo" || to.type === "objetivo") {
        kind = "contexto";
        note = "El objetivo queda en el mismo recorrido vital que el otro acontecimiento.";
      }
      if (!kind) continue;
      relations.push({
        fromEventId: from.id,
        toEventId: to.id,
        kind,
        note,
        fromAt: from.at,
        toAt: to.at
      });
    }
  }
  return relations;
}
