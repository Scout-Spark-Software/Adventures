/**
 * Removes location and device metadata from photos already stored in R2.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/strip-stored-photos.ts scan
 *   npx tsx --env-file=.env scripts/strip-stored-photos.ts backup  <folder>
 *   npx tsx --env-file=.env scripts/strip-stored-photos.ts apply   <folder>
 *   npx tsx --env-file=.env scripts/strip-stored-photos.ts restore <folder>
 *
 * The bucket is R2_BUCKET_NAME from the env file. The backup folder holds the
 * originals, location data included: keep it private and outside the repository.
 * After apply or restore, purge the Cloudflare cache, since photos are cached for a year.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  apply,
  backup,
  canonicalPath,
  isInside,
  restore,
  scan,
  type ObjectStore,
} from "../src/lib/storage/photo-cleanup";

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;

if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
  console.error(
    "Missing env vars: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME"
  );
  process.exit(1);
}

const bucket = R2_BUCKET_NAME;
const client = new S3Client({
  region: "auto",
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
});

const store: ObjectStore = {
  async list() {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token })
      );
      keys.push(...(page.Contents ?? []).map((object) => object.Key!));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
  },
  async get(key) {
    let object;
    try {
      object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
    return {
      body: await object.Body!.transformToByteArray(),
      contentType: object.ContentType,
      cacheControl: object.CacheControl,
      contentDisposition: object.ContentDisposition,
      metadata: object.Metadata,
      etag: object.ETag,
    };
  },
  async put(key, object) {
    // Without an ETag the write would be unconditional and could bring back a deleted photo.
    if (!object.etag) throw new Error(`No ETag for ${key}`);
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          IfMatch: object.etag,
          Body: object.body,
          ContentLength: object.body.length,
          ContentType: object.contentType,
          CacheControl: object.cacheControl,
          ContentDisposition: object.contentDisposition,
          Metadata: object.metadata,
        })
      );
    } catch (error) {
      // Replaced (412) or deleted (412 or 404) since it was read.
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode;
      if (status === 412 || status === 404) return false;
      throw error;
    }
    return true;
  },
};

const [command, folder] = process.argv.slice(2);

if (command === "scan") {
  console.log(`Bucket: ${bucket}`);
  console.log(await scan(store));
} else if (["backup", "apply", "restore"].includes(command) && folder) {
  const dir = resolve(folder);
  // The checkout this script is in, wherever it is run from.
  const checkout = await canonicalPath(fileURLToPath(new URL("..", import.meta.url)));
  if (isInside(checkout, await canonicalPath(dir))) {
    console.error("Choose a backup folder outside the repository.");
    process.exit(1);
  }
  console.log(`Bucket: ${bucket}`);
  const run = { backup, apply, restore }[command as "backup" | "apply" | "restore"];
  console.log(await run(store, dir, bucket));
} else {
  console.error("Usage: strip-stored-photos.ts scan | backup|apply|restore <folder>");
  process.exit(1);
}
