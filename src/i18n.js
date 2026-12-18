/* ===== Locale registry =====
 * Each file in locales/ calls registerLocale(code, { name, strings }).
 * English (en) is the reference: any key missing in another locale falls back to English.
 * Placeholders look like {name}. In texts, `code`, **bold** and https:// links are supported.
 */
const LOCALES = {};
function registerLocale(code, def) { LOCALES[code] = def; }
