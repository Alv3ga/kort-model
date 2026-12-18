/** Patrones multilingües (es, fr, nl) para intenciones deterministas. */

export const REMEMBER_PATTERNS = [
  /^(?:recuerda|guarda|anota)\s+(?:que\s+)?(.+)$/i,
  /^(?:souviens-toi|enregistre|note)\s+(?:que\s+)?(.+)$/i,
  /^(?:onthoud|bewaar|noteer)\s+(?:dat\s+)?(.+)$/i
];

export const LIST_PATTERNS = [
  /^(?:ens[eé]ñame lo que has guardado|qu[eé] has guardado|qu[eé] recuerdas|lista(?:r)? (?:los )?recuerdos|mu[eé]strame (?:los )?recuerdos)$/i,
  /^(?:montre(?:-moi)? ce que tu as enregistré|qu'as-tu enregistré|liste(?:r)? les souvenirs)$/i,
  /^(?:laat zien wat je hebt opgeslagen|wat heb je onthouden|lijst herinneringen)$/i
];

export const FINANCE_PATTERNS = [
  /\b(?:demo financiera|patrimonio de la demo|resumen financiero)\b/i,
  /\b(?:démo financière|patrimoine de la démo|résumé financier)\b/i,
  /\b(?:financiële demo|vermogen van de demo|financieel overzicht)\b/i
];