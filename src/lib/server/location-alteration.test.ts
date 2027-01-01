import { test } from "vitest";
import assert from "node:assert/strict";
import { makeLocationSnapshot, parseLocationValue } from "./location-alteration";
import { parseAlterationValue } from "./alteration-values";

const example = {
  address: "Trailhead",
  city: "Sacramento",
  state: "CA",
  country: "US",
  postalCode: "",
  latitude: 0,
  longitude: 0,
};

test("all three listing types accept structured location changes and preserve zero coordinates", () => {
  for (const type of ["hike", "camping_site", "backpacking"] as const) {
    assert.deepEqual(parseAlterationValue(type, "location", JSON.stringify(example)), {
      ...example,
      postalCode: null,
    });
  }
});

test("location rejects arbitrary columns, incorrect types, missing city/state and incomplete coordinates", () => {
  for (const value of [
    { ...example, addressId: "untrusted" },
    { ...example, featured: true },
    { ...example, city: " " },
    { ...example, state: 42 },
    { ...example, latitude: 91 },
    { ...example, longitude: -181 },
    { ...example, longitude: null },
    { ...example, latitude: "0" },
  ]) {
    assert.throws(() => parseLocationValue(JSON.stringify(value)));
  }
});

test("location may have unknown coordinates without guessing them", () => {
  const value = parseLocationValue(JSON.stringify({ city: "Sacramento", state: "CA" }));
  assert.equal(value.latitude, null);
  assert.equal(value.longitude, null);
  assert.equal(value.postalCode, null);
});

test("location snapshot includes address identity and preserves legacy exact values", () => {
  assert.deepEqual(makeLocationSnapshot(null, null), { addressId: null, location: null });
  assert.deepEqual(makeLocationSnapshot("old-address", example), {
    addressId: "old-address",
    location: example,
  });
  assert.throws(() => makeLocationSnapshot("missing", null));
  assert.throws(() => makeLocationSnapshot(null, example));
});
