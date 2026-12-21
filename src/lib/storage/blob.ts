import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  type _Object,
} from "@aws-sdk/client-s3";
import { error } from "@sveltejs/kit";
import { env } from "$env/dynamic/private";
import { MAX_STAGED_PHOTO_SIZE, requirePhotoMime, selectPrivateBucket } from "$lib/server/photo-bytes";
import { validatePhotoEvidence, type PhotoEvidence } from "$lib/server/agents/evidence";

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
const ALLOWED_DOCUMENT_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

export type FileType = "image" | "document";

export function validateFile(file: File, fileType: FileType): void {
  const allowedTypes = fileType === "image" ? ALLOWED_IMAGE_TYPES : ALLOWED_DOCUMENT_TYPES;

  if (!allowedTypes.includes(file.type)) {
    throw error(
      400,
      `Invalid file type. Allowed types for ${fileType}: ${allowedTypes.join(", ")}`
    );
  }

  if (file.size > MAX_FILE_SIZE) {
    throw error(400, `File size exceeds maximum of ${MAX_FILE_SIZE / 1024 / 1024}MB`);
  }
}

/** Strips leading slashes to produce a valid R2/S3 object key. */
function toKey(pathname: string): string {
  return pathname.replace(/^\/+/, "");
}

let _s3Client: S3Client | undefined;

function getS3Client(): S3Client {
  if (_s3Client) return _s3Client;

  const accountId = env.R2_ACCOUNT_ID;
  const accessKeyId = env.R2_ACCESS_KEY_ID;
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw error(500, "R2 storage not configured");
  }

  const endpoint = env.R2_ENDPOINT_OVERRIDE ?? `https://${accountId}.r2.cloudflarestorage.com`;

  _s3Client = new S3Client({
    region: "auto",
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: Boolean(env.R2_ENDPOINT_OVERRIDE),
  });

  return _s3Client;
}

// Staging credentials must be scoped to the private bucket, independently
// from the public media credentials. Never fall back to the public client.
let _stagingClient: S3Client | undefined;
function getStagingClient(): S3Client {
  const accountId = env.R2_ACCOUNT_ID;
  const accessKeyId = env.R2_STAGING_ACCESS_KEY_ID;
  const secretAccessKey = env.R2_STAGING_SECRET_ACCESS_KEY;
  if (!accountId || !accessKeyId || !secretAccessKey || accessKeyId === env.R2_ACCESS_KEY_ID) {
    throw error(503, "Private photo storage credentials not configured");
  }
  if (!_stagingClient) _stagingClient = new S3Client({
    region: "auto", endpoint: env.R2_ENDPOINT_OVERRIDE ?? `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: Boolean(env.R2_ENDPOINT_OVERRIDE),
  });
  return _stagingClient;
}

function getPublicUrl(key: string): string {
  let base = env.R2_PUBLIC_URL;
  if (!base) {
    throw error(500, "R2_PUBLIC_URL not configured");
  }
  if (!base.startsWith("http://") && !base.startsWith("https://")) {
    base = `https://${base}`;
  }
  return `${base.replace(/\/$/, "")}/${key}`;
}

function getBucketName(): string {
  const bucket = env.R2_BUCKET_NAME;
  if (!bucket) {
    throw error(500, "R2_BUCKET_NAME not configured");
  }
  return bucket;
}

export async function uploadFile(
  file: File,
  fileType: FileType,
  path: string
): Promise<{ url: string; pathname: string }> {
  validateFile(file, fileType);

  const client = getS3Client();
  const bucket = getBucketName();
  const key = toKey(path);

  const arrayBuffer = await file.arrayBuffer();

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: new Uint8Array(arrayBuffer),
      ContentType: file.type,
      ContentLength: file.size,
      // Paths include a timestamp so the content never changes at a given key.
      // Immutable caching maximises CDN cache hit rates and reduces R2 egress.
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  return { url: getPublicUrl(key), pathname: key };
}

export async function deleteFile(pathname: string): Promise<void> {
  // Licensed files are database-gated private objects. Deleting the files row
  // revokes access; retain the private bytes for the rights-history retention job.
  if (/^\/?api\/licensed-photos\/[0-9a-f-]{36}\/image$/.test(pathname)) return;
  const client = getS3Client();
  const bucket = getBucketName();
  // DeleteObjectCommand silently no-ops on missing keys — correct behaviour
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: toKey(pathname),
    })
  );
}

export async function listFiles(prefix: string): Promise<_Object[]> {
  const client = getS3Client();
  const bucket = getBucketName();
  const key = toKey(prefix);
  const all: _Object[] = [];
  let continuationToken: string | undefined;

  do {
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: key,
        ContinuationToken: continuationToken,
      })
    );
    all.push(...(response.Contents ?? []));
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);

  return all;
}



/** Internal staging primitive. Caller must authenticate, scope, quota and transactionally
 * persist the pending submission; only the human-only licensed photo route invokes it.
 * A distinct bucket must be configured PRIVATE in R2 (not just a different name).
 */
export async function stageLicensedPhoto(file: File, evidence: PhotoEvidence) {
  const errors = validatePhotoEvidence(evidence);
  if (errors.length) throw error(400, errors.join("; "));
  if (!file.size || file.size > MAX_STAGED_PHOTO_SIZE) throw error(400, "Invalid photo size");

  let bucket;
  try {
    bucket = selectPrivateBucket(env.R2_STAGING_BUCKET_NAME, env.R2_BUCKET_NAME);
  } catch {
    throw error(503, "Private photo staging is not configured");
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let mimeType;
  try {
    mimeType = requirePhotoMime(bytes, file.type);
  } catch {
    throw error(400, "Invalid photo format");
  }
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  const checksum = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const storageKey = `pending/${crypto.randomUUID()}`;
  await getStagingClient().send(new PutObjectCommand({
    Bucket: bucket,
    Key: storageKey,
    Body: bytes,
    ContentLength: bytes.byteLength,
    ContentType: mimeType,
    CacheControl: "private, no-store",
  }));
  // Never return a public or presigned URL for a pending image.
  return { storageKey, checksum, mimeType, fileSize: bytes.byteLength };
}

/** Only call after database-backed authorization. Never redirect to R2. */
export async function readStagedPhoto(storageKey: string, checksum: string, size: number): Promise<ArrayBuffer> {
  const bucket = selectPrivateBucket(env.R2_STAGING_BUCKET_NAME, env.R2_BUCKET_NAME);
  if (!/^pending\/[0-9a-f-]{36}$/.test(storageKey) || size <= 0 || size > MAX_STAGED_PHOTO_SIZE) {
    throw error(404, "Photo unavailable");
  }
  const result = await getStagingClient().send(new GetObjectCommand({ Bucket: bucket, Key: storageKey }));
  if (!result.Body || result.ContentLength !== size) throw error(503, "Photo unavailable");
  const bytes = Uint8Array.from(await result.Body.transformToByteArray());
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const actual = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (bytes.byteLength !== size || actual !== checksum) throw error(503, "Photo integrity check failed");
  return bytes.buffer;
}
