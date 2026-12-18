/** Patrones multilingües (es, en, fr, nl) para intenciones deterministas. */

export const REMEMBER_PATTERNS = [
  /^(?:recuerda|guarda|anota)\s+(?:que\s+)?(.+)$/i,
  /^(?:remember|save|note)\s+(?:that\s+)?(.+)$/i,
  /^(?:rappelle-toi|retiens|mémorise|souviens-toi|enregistre|note)\s+(?:que\s+)?(.+)$/i,
  /^(?:onthoud|bewaar|noteer)\s+(?:dat\s+)?(.+)$/i
];

export const LIST_PATTERNS = [
  /^(?:ens[eé]ñame lo que has guardado|qu[eé] has guardado|qu[eé] recuerdas|lista(?:r)? (?:los )?recuerdos|mu[eé]strame (?:los )?recuerdos)$/i,
  /^(?:show what you saved|what do you remember|list (?:my )?memories)$/i,
  /^(?:montre(?:-moi)? ce que tu as enregistré|qu'as-tu enregistré|liste(?:r)? les souvenirs)$/i,
  /^(?:laat zien wat je hebt opgeslagen|wat heb je onthouden|lijst herinneringen)$/i
];

export const FORGET_PATTERNS = [
  /^(?:borra|olvida|elimina)\s+(?:el\s+)?recuerdo\s+(.+)$/i,
  /^(?:delete|forget|remove)\s+(?:the\s+)?memory\s+(.+)$/i,
  /^(?:efface|oublie|supprime)\s+(?:le\s+)?souvenir\s+(.+)$/i,
  /^(?:verwijder|vergeet|wis)\s+(?:de\s+)?herinnering\s+(.+)$/i
];

export const PURGE_PATTERNS = [
  /^(?:purga|destruye(?: los)? datos de)\s+(?:el\s+)?recuerdo\s+(.+)$/i,
  /^(?:purge|wipe)\s+(?:the\s+)?memory(?: data)?\s+(.+)$/i,
  /^(?:purge|efface les données de)\s+(?:le\s+)?souvenir\s+(.+)$/i,
  /^(?:purgeer|wis gegevens van)\s+(?:de\s+)?herinnering\s+(.+)$/i
];

export const RULE_LEARN_PATTERNS = [
  /^(?:aprende la regla|regla aprendida)\s*[:]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/i,
  /^(?:learn rule|save rule)\s*[:]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/i,
  /^(?:apprends la règle|règle apprise)\s*[:]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/i,
  /^(?:leer regel|regel opslaan)\s*[:]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/i
];

export const RULE_LIST_PATTERNS = [
  /^(?:lista(?:r)? (?:las )?reglas aprendidas|qué reglas has aprendido)$/i,
  /^(?:list learned rules|what rules did you learn)$/i,
  /^(?:liste(?:r)? les règles apprises|quelles règles as-tu apprises)$/i,
  /^(?:lijst geleerde regels|welke regels heb je geleerd)$/i
];

export const RULE_FORGET_PATTERNS = [
  /^(?:borra|olvida|elimina)\s+(?:la\s+)?regla\s+(.+)$/i,
  /^(?:delete|forget|remove)\s+(?:the\s+)?rule\s+(.+)$/i,
  /^(?:efface|oublie|supprime)\s+(?:la\s+)?règle\s+(.+)$/i,
  /^(?:verwijder|vergeet|wis)\s+(?:de\s+)?regel\s+(.+)$/i
];

export const RULE_PURGE_PATTERNS = [
  /^(?:purga|destruye(?: los)? datos de)\s+(?:la\s+)?regla\s+(.+)$/i,
  /^(?:purge|wipe)\s+(?:the\s+)?rule(?: data)?\s+(.+)$/i,
  /^(?:purge|efface les données de)\s+(?:la\s+)?règle\s+(.+)$/i,
  /^(?:purgeer|wis gegevens van)\s+(?:de\s+)?regel\s+(.+)$/i
];

export const FINANCE_PATTERNS = [
  /\b(?:demo financiera|patrimonio de la demo|resumen financiero)\b/i,
  /\b(?:financial demo|demo net worth|finance summary)\b/i,
  /\b(?:démo financière|patrimoine de la démo|résumé financier)\b/i,
  /\b(?:financiële demo|vermogen van de demo|financieel overzicht)\b/i
];