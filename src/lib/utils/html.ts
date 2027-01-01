/** Escaping for the few places that build HTML strings outside Svelte's own escaping. */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * JSON-LD <script> element for use with {@html}. JSON.stringify leaves "<" as is,
 * so text containing "</script>" would otherwise end the element early.
 */
export function jsonLdScript(data: unknown): string {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<script type="application/ld+json">${json}</${"script"}>`;
}
