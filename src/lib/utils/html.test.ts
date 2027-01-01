import { describe, expect, it } from "vitest";
import { escapeHtml, jsonLdScript } from "./html";

describe("escapeHtml", () => {
  it("escapes characters that could open a tag or leave an attribute", () => {
    expect(escapeHtml(`<b a="1" b='2'>&`)).toBe("&lt;b a=&quot;1&quot; b=&#39;2&#39;&gt;&amp;");
  });
});

describe("jsonLdScript", () => {
  it("keeps user text inside the script element", () => {
    const name = "Ridge <loop> & </more> <!-- notes";
    const out = jsonLdScript({ name });
    const body = out.slice(out.indexOf(">") + 1, out.lastIndexOf("<"));
    expect(body).not.toContain("<");
    expect(JSON.parse(body)).toEqual({ name });
  });
});
