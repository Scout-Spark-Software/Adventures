import { test } from "vitest";
import assert from "node:assert/strict";
import {
  getAlterationTarget,
  isReviewStatus,
  isReviewType,
  parseAlterationValue,
  serializeAlterationValue,
} from "./alteration-values";

test("only explicit review types and final statuses are accepted", () => {
  assert.equal(isReviewType("backpacking"), true);
  assert.equal(isReviewType("users"), false);
  assert.equal(isReviewStatus("approved"), true);
  assert.equal(isReviewStatus("pending"), false);
});

test("alterations require exactly one target across all three listing types", () => {
  const empty = { hikeId: null, campingSiteId: null, backpackingId: null };
  assert.equal(getAlterationTarget(empty), null);
  assert.equal(getAlterationTarget({ ...empty, hikeId: "a", backpackingId: "b" }), null);
  assert.deepEqual(getAlterationTarget({ ...empty, backpackingId: "b" }), {
    type: "backpacking",
    id: "b",
  });
  assert.deepEqual(getAlterationTarget({ ...empty, campingSiteId: "c" }), {
    type: "camping_site",
    id: "c",
  });
});

test("protected fields cannot be changed through ordinary alteration proposals", () => {
  for (const field of ["status", "featured", "createdBy", "slug", "__proto__", "constructor"]) {
    assert.throws(() => parseAlterationValue("hike", field, "approved"));
  }
  assert.throws(() => parseAlterationValue("camping_site", "difficulty", "easy"));
});

test("typed values preserve false, zero, arrays and nullable snapshots", () => {
  assert.equal(parseAlterationValue("hike", "waterSources", "false"), false);
  assert.equal(parseAlterationValue("camping_site", "costPerNight", "0"), "0");
  assert.equal(parseAlterationValue("backpacking", "numberOfNights", "0"), 0);
  assert.deepEqual(parseAlterationValue("hike", "features", '["waterfall"]'), ["waterfall"]);
  assert.equal(serializeAlterationValue(false), "false");
  assert.equal(serializeAlterationValue(0), "0");
  assert.equal(serializeAlterationValue(null), null);
  assert.equal(serializeAlterationValue([]), "[]");
});

test("invalid enum, numeric, boolean and JSON values fail before approval", () => {
  for (const [type, field, value] of [
    ["hike", "difficulty", "impossible"],
    ["hike", "distance", "Infinity"],
    ["hike", "distance", "-1"],
    ["hike", "dogFriendly", "yes"],
    ["backpacking", "numberOfDays", "1.2"],
    ["camping_site", "amenities", '{"unexpected":true}'],
    ["camping_site", "councilId", "not-an-id"],
  ] as const)
    assert.throws(() => parseAlterationValue(type, field, value));
});

test("route waypoints only accept bounded coordinates and optional labels", () => {
  assert.deepEqual(parseAlterationValue("backpacking", "waypoints", '[{"lat":40,"lng":-120}]'), [
    { lat: 40, lng: -120 },
  ]);
  assert.throws(() => parseAlterationValue("backpacking", "waypoints", '[{"lat":91,"lng":-120}]'));
  assert.throws(() =>
    parseAlterationValue("backpacking", "waypoints", '[{"lat":40,"lng":-120,"status":"approved"}]')
  );
});
