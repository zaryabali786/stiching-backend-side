/**
 * Free text from a search box, made safe to place inside a PostgREST `.or('col.ilike.%text%')` filter string.
 * Anything that could end the value or add a condition ( ) , * " \ : % is turned into a space.
 */
export const safeSearchText = (value, max = 80) =>
  String(value ?? '')
    .replace(/[^\p{L}\p{N}@#\s._+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
