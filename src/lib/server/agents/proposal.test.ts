import { test } from "vitest";
import assert from "node:assert/strict";
import { factualFields, materializationBlockers, validateProposal, proposalHash } from "./proposal";
import { matchesCurrentProvenance, planApprovedSources } from "./provenance";

const now = new Date("2026-12-21T12:00:00Z");
const base = {
  operation: "create", entityType: "hike", runId: "weekly-01", idempotencyKey: "hike-01",
  fields: { name: "Example trail", dogFriendly: false, distance: 0, distanceUnit: "miles", features: [],
    description: null, location: { latitude: 0, longitude: 0, city: "Example", state: null } },
  evidence: [{
    url: "https://example.org/trail#information", organization: "Example Land Manager",
    pageTitle: "Trail information", verifiedAt: "2026-12-21",
    fields: ["name", "dogFriendly", "distance", "distanceUnit", "features", "location.latitude", "location.longitude", "location.city"],
    excerpt: "Illustrative test metadata only",
  }],
};

test("derives all factual paths, including false, zero, empty arrays and location leaves", () => {
  const proposal = validateProposal(base, now);
  assert.deepEqual(factualFields(proposal.fields), {
    name: "Example trail", dogFriendly: false, distance: 0, distanceUnit: "miles", features: [],
    "location.latitude": 0, "location.longitude": 0, "location.city": "Example",
  });
  assert.deepEqual(materializationBlockers(proposal), []);
  const mappings = planApprovedSources(proposal).flatMap(source => source.claims);
  assert.equal(mappings.length, 8);
  assert.equal(mappings.find(m => m.fieldPath === "dogFriendly")?.observedValue, false);
});

test("missing or extraneous evidence fails, including guessed unknowns and coordinates", () => {
  for (const fields of [base.evidence[0].fields.filter(f => f !== "dogFriendly"), [...base.evidence[0].fields, "description"], [...base.evidence[0].fields, "location"]]) {
    assert.throws(() => validateProposal({ ...base, evidence: [{ ...base.evidence[0], fields }] }, now));
  }
  assert.throws(() => validateProposal({ ...base, fields: { ...base.fields, location: { city: "Example", latitude: 1 } } }, now));
});

test("rejects privileged or cross-entity fields, malformed facts, and extra metadata", () => {
  for (const fields of [{ status: "approved" }, { featured: true }, { createdBy: "admin" },
    { petPolicy: "allowed" }, { dogFriendly: "false" }, { distance: "0" }, { addressId: "other" },
    { distance: -1 }, { name: "" }, { features: [1] }]) {
    assert.throws(() => validateProposal({ ...base, fields: { ...base.fields, ...fields } }, now));
  }
  assert.throws(() => validateProposal({ ...base, agentId: "forged" }, now));
  assert.throws(() => validateProposal({ ...base, evidence: [{ ...base.evidence[0], license: "unknown" }] }, now));
});

test("camping drafts preserve unknown mandatory policies and cannot materialize without verification", () => {
  const draft = validateProposal({ ...base, entityType: "camping_site",
    fields: { name: "Illustrative camp", petPolicy: null, reservationRequired: false, costPerNight: 0 },
    evidence: [{ ...base.evidence[0], fields: ["name", "reservationRequired", "costPerNight"] }] }, now);
  assert.deepEqual(materializationBlockers(draft), ["petPolicy", "siteType", "firePolicy"]);
  assert.equal(draft.fields.petPolicy, null);
  assert.equal(draft.fields.reservationRequired, false);
});

test("unknown measurement units block creation rather than imposing a miles default", () => {
  const draft = validateProposal({ ...base, fields: { name: "Trail", distance: 2 },
    evidence: [{ ...base.evidence[0], fields: ["name", "distance"] }] }, now);
  assert.deepEqual(materializationBlockers(draft), ["distanceUnit"]);
});

test("alterations require one field, target UUID, observed version and factual evidence", () => {
  const alteration = { ...base, operation: "alter", targetId: "f2c6466f-ddec-4ab9-8d55-1c0dc64d271e",
    expectedUpdatedAt: "2026-12-20T12:00:00.000Z", fields: { dogFriendly: false },
    evidence: [{ ...base.evidence[0], fields: ["dogFriendly"] }] };
  assert.equal(validateProposal(alteration, now).operation, "alter");
  assert.throws(() => validateProposal({ ...alteration, expectedUpdatedAt: null }, now));
  assert.throws(() => validateProposal({ ...alteration, fields: { dogFriendly: null } }, now));
  assert.throws(() => validateProposal({ ...alteration, fields: { dogFriendly: false, distance: 2 } }, now));
  assert.throws(() => validateProposal({ ...alteration, fields: { distanceUnit: "kilometers" },
    evidence: [{ ...base.evidence[0], fields: ["distanceUnit"] }] }, now));
});

test("canonical request hashes ignore object order and key, but change for different claims or source metadata", async () => {
  const first = validateProposal(base, now);
  const second = validateProposal({ ...base, idempotencyKey: "another-key", fields: Object.fromEntries(Object.entries(base.fields).reverse()) }, now);
  assert.equal(await proposalHash(first), await proposalHash(second));
  assert.notEqual(await proposalHash(first), await proposalHash(validateProposal({ ...base, fields: { ...base.fields, dogFriendly: true } }, now)));
  assert.notEqual(await proposalHash(first), await proposalHash(validateProposal({ ...base,
    evidence: [{ ...base.evidence[0], excerpt: "Different evidence" }] }, now)));
});

test("source history is not current after a changed listing version or value", () => {
  const record = { listingVersion: "v1", observedValue: false };
  assert.equal(matchesCurrentProvenance(record, { listingVersion: "v1", value: false }), true);
  assert.equal(matchesCurrentProvenance(record, { listingVersion: "v2", value: false }), false);
  assert.equal(matchesCurrentProvenance(record, { listingVersion: "v1", value: true }), false);
});

test("campground amenity and facility claims require individual evidence, including false", () => {
  const input = { ...base, entityType: "camping_site",
    fields: { name: "Example camp", amenities: { water: false }, facilities: { tentSites: true } },
    evidence: [{ ...base.evidence[0], fields: ["name", "amenities.water", "facilities.tentSites"] }] };
  const draft = validateProposal(input, now);
  assert.equal(factualFields(draft.fields)["amenities.water"], false);
  assert.throws(() => validateProposal({ ...input, evidence: [{ ...input.evidence[0], fields: ["name", "amenities", "facilities"] }] }, now));
  assert.throws(() => validateProposal({ ...input, fields: { ...input.fields, amenities: ["water"] } }, now));
});
