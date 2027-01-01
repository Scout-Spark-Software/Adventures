import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({
  query: {
    hikes: { findFirst: vi.fn() },
    campingSites: { findFirst: vi.fn() },
    backpacking: { findFirst: vi.fn() },
    addresses: { findFirst: vi.fn() },
    files: { findFirst: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("$lib/db", () => ({ db: { query } }));

import { load as hikeEdit } from "../../routes/hikes/[id]/edit/+page.server";
import { load as campingEdit } from "../../routes/camping/[id]/edit/+page.server";
import { load as backpackingEdit } from "../../routes/backpacking/[id]/edit/+page.server";
import { GET as listFiles } from "../../routes/api/files/+server";
import { GET as getFile } from "../../routes/api/files/[id]/+server";

const owner = { id: "owner", role: "member" } as const;
const other = { id: "other", role: "member" } as const;
const admin = { id: "admin", role: "admin" } as const;
type Viewer = typeof owner | typeof other | typeof admin | null;

const ID = "11111111-1111-4111-8111-111111111111";
const file = { id: ID, entityType: "hike", entityId: ID, uploadedBy: owner.id };

function listing(status: "pending" | "approved" | "rejected") {
  return { id: ID, createdBy: owner.id, status, addressId: null };
}

function pageEvent(viewer: Viewer) {
  return {
    locals: { user: viewer, userId: viewer?.id ?? null },
    params: { id: "a-slug" },
    url: new URL("http://localhost/hikes/a-slug/edit"),
    fetch: async () => new Response("[]"),
  } as any;
}

function listEvent(viewer: Viewer, type = "hike", id = ID) {
  return {
    locals: { user: viewer },
    url: new URL(`http://localhost/api/files?entity_type=${type}&entity_id=${id}`),
  } as any;
}

const fileEvent = (viewer: Viewer) => ({ locals: { user: viewer }, params: { id: ID } }) as any;

beforeEach(() => {
  vi.resetAllMocks();
  query.files.findMany.mockResolvedValue([file]);
  query.files.findFirst.mockResolvedValue(file);
});

describe.each([
  ["hike", hikeEdit, query.hikes],
  ["camping site", campingEdit, query.campingSites],
  ["backpacking", backpackingEdit, query.backpacking],
])("%s edit page", (_name, load, table) => {
  const open = (viewer: Viewer) => load(pageEvent(viewer));

  it.each(["pending", "rejected"] as const)("allows only owner and admin when %s", async (s) => {
    table.findFirst.mockResolvedValue(listing(s));
    await expect(open(owner)).resolves.toBeTruthy();
    await expect(open(admin)).resolves.toBeTruthy();
    await expect(open(other)).rejects.toMatchObject({ status: 404 });
  });

  it("allows members to suggest edits to an approved listing", async () => {
    table.findFirst.mockResolvedValue(listing("approved"));
    await expect(open(other)).resolves.toBeTruthy();
    await expect(open(null)).rejects.toMatchObject({ status: 302 });
  });
});

describe.each([
  ["hike", query.hikes],
  ["camping_site", query.campingSites],
  ["backpacking", query.backpacking],
] as const)("%s files", (type, table) => {
  const list = async (viewer: Viewer) => listFiles(listEvent(viewer, type));

  it("limits a pending listing's files to owner and admin, uncached", async () => {
    table.findFirst.mockResolvedValue(listing("pending"));
    for (const viewer of [owner, admin]) {
      const res = await list(viewer);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    }
    for (const viewer of [null, other]) {
      await expect(list(viewer)).rejects.toMatchObject({ status: 404 });
    }
  });

  it("limits a rejected listing's files to admin", async () => {
    table.findFirst.mockResolvedValue(listing("rejected"));
    await expect(list(admin)).resolves.toBeTruthy();
    await expect(list(owner)).rejects.toMatchObject({ status: 404 });
    await expect(list(null)).rejects.toMatchObject({ status: 404 });
  });

  it("serves an approved listing's files publicly without uploader IDs", async () => {
    table.findFirst.mockResolvedValue(listing("approved"));
    const res = await list(null);
    expect(res.headers.get("Cache-Control")).toContain("public");
    expect((await res.json())[0]).not.toHaveProperty("uploadedBy");
  });
});

describe("file requests", () => {
  it("rejects a malformed listing ID and unknown type", async () => {
    expect((await listFiles(listEvent(null, "hike", "nope"))).status).toBe(400);
    expect((await listFiles(listEvent(null, "other"))).status).toBe(400);
  });

  it("refuses files of a missing listing", async () => {
    await expect(async () => listFiles(listEvent(admin))).rejects.toMatchObject({ status: 404 });
  });

  it("applies the same rule to a single file", async () => {
    query.hikes.findFirst.mockResolvedValue(listing("pending"));
    await expect(async () => getFile(fileEvent(null))).rejects.toMatchObject({ status: 404 });
    await expect(async () => getFile(fileEvent(other))).rejects.toMatchObject({ status: 404 });
    const res = await getFile(fileEvent(owner));
    expect(await res.json()).not.toHaveProperty("uploadedBy");
  });
});
