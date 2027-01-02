import { mkdir, mkdtemp, readdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  apply,
  backup,
  canonicalPath,
  isInside,
  restore,
  scan,
  type ObjectStore,
  type StoredObject,
} from "./photo-cleanup";

// A minimal JPEG, with or without a comment segment for the cleanup to remove.
const jpeg = (comment?: string) =>
  new Uint8Array([
    ...[0xff, 0xd8],
    ...(comment
      ? [0xff, 0xfe, 0, comment.length + 2, ...[...comment].map((c) => c.charCodeAt(0))]
      : []),
    ...[0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9],
  ]);

// Like R2, a write applies only if the object is still the version that was read.
function memoryStore(objects: Map<string, StoredObject>): ObjectStore {
  const etag = (object: StoredObject) => Buffer.from(object.body).toString("base64");
  return {
    list: async () => [...objects.keys()],
    get: async (key) => {
      const object = objects.get(key);
      return object ? { ...object, etag: etag(object) } : null;
    },
    put: async (key, { etag: expected, ...object }) => {
      const current = objects.get(key);
      if (!current || etag(current) !== expected) return false;
      objects.set(key, object);
      return true;
    },
  };
}

let objects: Map<string, StoredObject>;
let store: ObjectStore;
let dir: string;

beforeEach(async () => {
  objects = new Map([
    ["hikes/1/a.jpg", { body: jpeg("secret"), contentType: "image/jpeg", cacheControl: "x" }],
    ["hikes/1/clean.jpg", { body: jpeg(), contentType: "image/jpeg" }],
    ["hikes/1/broken.jpg", { body: new Uint8Array([1, 2, 3]) }],
    ["hikes/1/map.pdf", { body: new Uint8Array([4, 5, 6]) }],
  ]);
  store = memoryStore(objects);
  dir = await mkdtemp(join(tmpdir(), "photos-"));
});

describe("stored photo cleanup", () => {
  it("scans without changing anything", async () => {
    expect(await scan(store)).toEqual({
      total: 4,
      dirty: ["hikes/1/a.jpg"],
      unreadable: ["hikes/1/broken.jpg"],
    });
    expect(objects.get("hikes/1/a.jpg")!.body).toEqual(jpeg("secret"));
  });

  it("changes nothing that is not backed up", async () => {
    expect(await apply(store, dir, "b")).toEqual({ rewritten: 0, skipped: [] });
    expect(objects.get("hikes/1/a.jpg")!.body).toEqual(jpeg("secret"));
  });

  it("backs up, cleans and restores, keeping the object's headers", async () => {
    const original = objects.get("hikes/1/a.jpg")!;
    expect(await backup(store, dir, "b")).toEqual({ added: 1, held: 1 });
    expect(await apply(store, dir, "b")).toEqual({ rewritten: 1, skipped: [] });
    expect(objects.get("hikes/1/a.jpg")).toEqual({ ...original, body: jpeg() });

    // A second pass finds nothing and keeps the original copy.
    expect(await backup(store, dir, "b")).toEqual({ added: 0, held: 1 });

    expect(await restore(store, dir, "b")).toEqual({ restored: 1, skipped: [] });
    expect(objects.get("hikes/1/a.jpg")).toEqual(original);
  });

  it("does not restore over a photo replaced since the backup", async () => {
    await backup(store, dir, "b");
    await apply(store, dir, "b");
    objects.set("hikes/1/a.jpg", { body: jpeg("new") });
    expect(await restore(store, dir, "b")).toEqual({ restored: 0, skipped: ["hikes/1/a.jpg"] });
    expect(objects.get("hikes/1/a.jpg")!.body).toEqual(jpeg("new"));
  });

  it("keeps the earlier manifest if writing the next one fails", async () => {
    await backup(store, dir, "b");
    const before = await readFile(join(dir, "manifest.json"), "utf8");
    // A directory where the temporary file goes makes the next write fail.
    await mkdir(join(dir, "manifest.json.tmp"));
    objects.set("hikes/1/b.jpg", { body: jpeg("more") });
    await expect(backup(store, dir, "b")).rejects.toThrow();
    expect(await readFile(join(dir, "manifest.json"), "utf8")).toBe(before);
  });

  it("keeps a shared copy intact if writing it again fails", async () => {
    await backup(store, dir, "b");
    const [copy] = (await readdir(dir)).filter((name) => name !== "manifest.json");
    // A directory where the temporary file goes makes the next write fail.
    await mkdir(join(dir, `${copy}.tmp`));
    objects.set("hikes/1/twin.jpg", { body: jpeg("secret") });
    await expect(backup(store, dir, "b")).rejects.toThrow();
    expect(new Uint8Array(await readFile(join(dir, copy)))).toEqual(jpeg("secret"));
  });

  it("does not bring back a deleted photo", async () => {
    await backup(store, dir, "b");
    objects.delete("hikes/1/a.jpg");
    expect(await apply(store, dir, "b")).toEqual({ rewritten: 0, skipped: [] });
    expect(await restore(store, dir, "b")).toEqual({ restored: 0, skipped: [] });
    expect(objects.has("hikes/1/a.jpg")).toBe(false);
  });

  it.each([
    ["apply", apply],
    ["restore", restore],
  ])("%s does not recreate a photo deleted while it is being rewritten", async (_, run) => {
    await backup(store, dir, "b");
    if (run === restore) await apply(store, dir, "b");
    const deleting: ObjectStore = {
      ...store,
      get: async (key) => {
        const object = await store.get(key);
        objects.delete(key);
        return object;
      },
    };
    expect(await run(deleting, dir, "b")).toMatchObject({ skipped: ["hikes/1/a.jpg"] });
    expect(objects.has("hikes/1/a.jpg")).toBe(false);
  });

  it("refuses a damaged backup or one from another bucket", async () => {
    await backup(store, dir, "b");
    await expect(apply(store, dir, "other")).rejects.toThrow('not "other"');

    const [file] = (await readdir(dir)).filter((name) => name !== "manifest.json");
    await writeFile(join(dir, file), "damaged");
    await expect(apply(store, dir, "b")).rejects.toThrow("damaged");
    expect(objects.get("hikes/1/a.jpg")!.body).toEqual(jpeg("secret"));
  });
});

describe("backup folder check", () => {
  it.each([
    ["/repo", true],
    ["/repo/backups", true],
    ["/repo/..photos", true],
    ["/repo-backups", false],
    ["/elsewhere/..photos", false],
    ["/", false],
  ])("%s inside the repository: %s", (path, inside) => {
    expect(isInside("/repo/", path)).toBe(inside);
  });
});

describe("canonicalPath", () => {
  it("follows symlinks, also above parts that do not exist yet", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "paths-")));
    await mkdir(join(root, "repo"));
    await symlink(join(root, "repo"), join(root, "outside"));
    expect(await canonicalPath(join(root, "outside", "new", "folder"))).toBe(
      join(root, "repo", "new", "folder")
    );
  });

  it("refuses a symlink that leads nowhere", async () => {
    const root = await mkdtemp(join(tmpdir(), "paths-"));
    await symlink(join(root, "missing"), join(root, "link"));
    await expect(canonicalPath(join(root, "link"))).rejects.toThrow("broken symlink");
  });
});
