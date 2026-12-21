import { test } from "vitest";
import assert from "node:assert/strict";
import { effectiveAgentScopes, isAgentScope } from "./scopes";
import { digestAgentToken, generateAgentToken, parseAgentToken } from "./credentials";
import { authenticateAgent, type AgentCredentialRecord } from "./authenticate";
import { validateFieldEvidence, validatePhotoEvidence } from "./evidence";

const now = new Date("2026-12-21T12:00:00Z");
const pepper = "test-only-pepper-32-or-more-bytes!";

test("scopes are intersected; admin, publish, delete and wildcards cannot be granted", () => {
  assert.deepEqual(
    effectiveAgentScopes(
      ["listings:read", "photos:submit", "admin", "*", "listings:publish"],
      ["listings:read", "listings:submit", "admin", "*", "listings:publish"]
    ),
    ["listings:read"]
  );
  assert.equal(isAgentScope("listings:delete"), false);
  assert.equal(isAgentScope("moderation:approve"), false);
});

test("opaque tokens are random and strictly parsed; verify only against digest", async () => {
  const token = generateAgentToken("live");
  assert.notEqual(token, generateAgentToken("live"));
  assert.equal(parseAgentToken(token)?.environment, "live");
  assert.equal(parseAgentToken(token + "\n"), null);
  assert.equal(parseAgentToken("Bearer " + token), null);
  const digest = await digestAgentToken(token, pepper);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, token);
});

test("authentication fails closed for expired, revoked, disabled, wrong-env and forged tokens", async () => {
  const token = generateAgentToken("test");
  const parsed = parseAgentToken(token)!;
  const record: AgentCredentialRecord = {
    id: "token-id",
    agentId: "agent-id",
    publicId: parsed.publicId,
    tokenHash: await digestAgentToken(token, pepper),
    environment: "test",
    scopes: ["listings:read", "listings:publish"],
    expiresAt: new Date("2026-12-22T00:00:00Z"),
    revokedAt: null,
    agent: { id: "agent-id", enabled: true, scopes: ["listings:read", "listings:publish"] },
  };
  const authenticate = (value = token, candidate: AgentCredentialRecord | null = record) =>
    authenticateAgent(value, { environment: "test", pepper, now, findCredential: async () => candidate });

  assert.deepEqual(await authenticate(), {
    kind: "agent",
    agentId: "agent-id",
    credentialId: "token-id",
    scopes: ["listings:read"],
  });
  assert.equal(await authenticate(token, { ...record, revokedAt: now }), null);
  assert.equal(await authenticate(token, { ...record, expiresAt: now }), null);
  assert.equal(await authenticate(token, { ...record, agent: { ...record.agent, enabled: false } }), null);
  assert.equal(await authenticate(token, { ...record, environment: "live" }), null);
  assert.equal(await authenticate(token, null), null);
  assert.equal(await authenticate(token.slice(0, -64) + "0".repeat(64)), null);
  assert.equal(await authenticate(token.replace("asp_test_", "asp_live_")), null);
});

const evidence = {
  url: "https://example.org/official-trail",
  organization: "Example Land Manager",
  pageTitle: "Trail details",
  verifiedAt: "2026-12-20",
  fields: ["distance", "waterSources"],
  excerpt: "2 miles; no drinking water.",
};

test("every submitted factual field requires matching evidence, including false/zero claims", () => {
  assert.deepEqual(validateFieldEvidence(["distance", "waterSources"], [evidence], now), []);
  assert.match(validateFieldEvidence(["distance", "waterSources", "cost"], [evidence], now).join(), /Missing evidence for cost/);
  assert.match(validateFieldEvidence(["distance"], [evidence], now).join(), /unsupplied field/);
  assert.notEqual(validateFieldEvidence(["distance"], [], now).length, 0);
});

test("sources reject malformed dates and unsafe URL schemes", () => {
  for (const item of [
    { ...evidence, url: "javascript:alert(1)" },
    { ...evidence, url: "https://alice:secret@example.org" },
    { ...evidence, verifiedAt: "2026-02-30" },
    { ...evidence, verifiedAt: "2026-12-22" },
  ]) {
    assert.notEqual(validateFieldEvidence(["distance", "waterSources"], [item], now).length, 0);
  }
});

const photo = {
  sourceUrl: "https://example.org/photo",
  license: "CC-BY-4.0",
  licenseEvidenceUrl: "https://example.org/photo-license",
  creator: "Example Photographer",
  rightsHolder: "Example Photographer",
  attribution: "Example Photographer / CC BY 4.0",
  verifiedAt: "2026-12-20",
};

test("photo metadata requires source, license evidence, credit and eligible rights", () => {
  assert.deepEqual(validatePhotoEvidence(photo, now), []);
  for (const license of ["unknown", "CC-BY-NC-4.0", "CC-BY-ND-4.0", "CC-BY-SA-4.0", "permission"]) {
    assert.notEqual(validatePhotoEvidence({ ...photo, license }, now).length, 0);
  }
  assert.notEqual(validatePhotoEvidence({ ...photo, licenseEvidenceUrl: "" }, now).length, 0);
  assert.notEqual(validatePhotoEvidence({ ...photo, attribution: "" }, now).length, 0);
  assert.notEqual(validatePhotoEvidence({ ...photo, rightsHolder: "" }, now).length, 0);
});
