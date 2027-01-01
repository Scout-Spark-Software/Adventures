/**
 * Strips metadata from photos that are already in storage, keeping a copy of every
 * original so the change can be undone. Used by scripts/strip-stored-photos.ts.
 */
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { stripImageMetadata } from "./image-metadata";

export interface StoredObject {
  body: Uint8Array;
  contentType?: string;
  cacheControl?: string;
  contentDisposition?: string;
  metadata?: Record<string, string>;
  /** Identifies the stored version that was read. */
  etag?: string;
}

export interface ObjectStore {
  list(): Promise<string[]>;
  /** Null if the object no longer exists. */
  get(key: string): Promise<StoredObject | null>;
  /**
   * Writes only if the stored object is still the version named by `object.etag`, checked as part
   * of the write. Returns false, writing nothing, if it was deleted or replaced meanwhile.
   */
  put(key: string, object: StoredObject): Promise<boolean>;
}

interface BackupEntry extends Omit<StoredObject, "body" | "etag"> {
  sha256: string;
}

interface Manifest {
  bucket: string;
  objects: Record<string, BackupEntry>;
}

/**
 * Where `path` really points, following symlinks, including when its last parts do not exist yet.
 * A symlink that leads nowhere is refused, since its target cannot be checked.
 */
export async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const link = await lstat(path).catch(() => null);
    if (link?.isSymbolicLink()) throw new Error(`${path} is a broken symlink`);
    return join(await canonicalPath(dirname(path)), basename(path));
  }
}

/** Whether `path` is `folder` or anywhere under it. A name such as "..photos" is still inside. */
export function isInside(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The cleaned bytes if this object is a photo that would change, otherwise null. */
function cleaned(body: Uint8Array): Uint8Array | null {
  const result = stripImageMetadata(body);
  if (!result || sha256(result.bytes) === sha256(body)) return null;
  return result.bytes;
}

const looksLikeImage = (key: string) => /\.(jpe?g|png|webp)$/i.test(key);

async function loadManifest(dir: string, bucket: string): Promise<Manifest> {
  let text: string;
  try {
    text = await readFile(join(dir, "manifest.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { bucket, objects: {} };
  }
  const manifest = JSON.parse(text) as Manifest;
  if (manifest.bucket !== bucket) {
    throw new Error(`This backup is of bucket "${manifest.bucket}", not "${bucket}"`);
  }
  return manifest;
}

/** Replaces a file in one step, so an interrupted run leaves any earlier version intact. */
async function writeWhole(path: string, data: string | Uint8Array) {
  await writeFile(`${path}.tmp`, data, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

/** Reads a backed-up original, failing if the copy on disk is not what was downloaded. */
async function readBackup(dir: string, entry: BackupEntry): Promise<Uint8Array> {
  const body = new Uint8Array(await readFile(join(dir, entry.sha256)));
  if (sha256(body) !== entry.sha256) throw new Error(`Backup file ${entry.sha256} is damaged`);
  return body;
}

/** Read-only: which photos still carry metadata, and which could not be read. */
export async function scan(store: ObjectStore) {
  const dirty: string[] = [];
  const unreadable: string[] = [];
  let total = 0;
  for (const key of await store.list()) {
    const object = await store.get(key);
    if (!object) continue;
    total++;
    const { body } = object;
    if (cleaned(body)) dirty.push(key);
    else if (looksLikeImage(key) && !stripImageMetadata(body)) unreadable.push(key);
  }
  return { total, dirty, unreadable };
}

/** Saves the originals of every photo that would change. Never overwrites an earlier copy. */
export async function backup(store: ObjectStore, dir: string, bucket: string) {
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);
  const manifest = await loadManifest(dir, bucket);
  let added = 0;
  for (const key of await store.list()) {
    const object = await store.get(key);
    if (!object || !cleaned(object.body)) continue;
    const { body, etag: _etag, ...details } = object;
    const digest = sha256(body);
    const existing = manifest.objects[key];
    if (existing) {
      if (existing.sha256 !== digest) throw new Error(`${key} changed since it was backed up`);
      continue;
    }
    // Photos with identical bytes share a copy, so one already relied on is never half-written.
    await writeWhole(join(dir, digest), body);
    const entry = { sha256: digest, ...details };
    await readBackup(dir, entry);
    manifest.objects[key] = entry;
    added++;
    await writeWhole(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  }
  return { added, held: Object.keys(manifest.objects).length };
}

/** Rewrites backed-up photos without their metadata. Anything not backed up is left alone. */
export async function apply(store: ObjectStore, dir: string, bucket: string) {
  const manifest = await loadManifest(dir, bucket);
  const entries = Object.entries(manifest.objects);
  // Check the whole backup before changing anything.
  for (const [, entry] of entries) await readBackup(dir, entry);

  let rewritten = 0;
  const skipped: string[] = [];
  for (const [key, entry] of entries) {
    const current = await store.get(key);
    // Deleted since the backup: do not bring it back.
    if (!current) continue;
    const body = cleaned(current.body);
    if (!body) continue;
    if (sha256(current.body) !== entry.sha256 || !(await store.put(key, { ...current, body }))) {
      skipped.push(key);
      continue;
    }
    const written = await store.get(key);
    if (written && sha256(written.body) !== sha256(body)) {
      throw new Error(`${key} did not read back as written; its original is in the backup folder`);
    }
    rewritten++;
  }
  return { rewritten, skipped };
}

/**
 * Puts the originals back where the stored photo is still the one `apply` wrote. Photos deleted
 * since the backup stay deleted, and photos replaced since are left as they are.
 */
export async function restore(store: ObjectStore, dir: string, bucket: string) {
  const manifest = await loadManifest(dir, bucket);
  let restored = 0;
  const skipped: string[] = [];
  for (const [key, { sha256: digest, ...details }] of Object.entries(manifest.objects)) {
    const current = await store.get(key);
    if (!current) continue;
    // Already the original: nothing to do.
    const currentDigest = sha256(current.body);
    if (currentDigest === digest) continue;
    const body = await readBackup(dir, { sha256: digest });
    const applied = cleaned(body);
    if (
      !applied ||
      sha256(applied) !== currentDigest ||
      !(await store.put(key, { ...details, body, etag: current.etag }))
    ) {
      skipped.push(key);
      continue;
    }
    const written = await store.get(key);
    if (written && sha256(written.body) !== digest) {
      throw new Error(`${key} did not read back correctly`);
    }
    restored++;
  }
  return { restored, skipped };
}
