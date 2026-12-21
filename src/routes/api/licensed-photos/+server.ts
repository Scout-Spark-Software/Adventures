import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { requireAuth } from "$lib/auth/middleware";
import { photoWorkflowEnabled, submitLicensedPhoto } from "$lib/server/photo-moderation";
import type { PhotoDecoder } from "$lib/server/licensed-photo-format";
import { isValidUuid } from "$lib/utils/uuid";

export const POST: RequestHandler = async (event) => {
  const user = requireAuth(event);
  if (!photoWorkflowEnabled()) throw error(503, "Licensed photo workflow is not enabled");
  const platform = event.platform?.env as unknown as { IMAGES?: PhotoDecoder; RATE_LIMITER_IMAGE?: { limit(options: {key: string}): Promise<{success: boolean}> } } | undefined;
  if (!platform?.IMAGES || !platform.RATE_LIMITER_IMAGE) throw error(503, "Photo workflow unavailable");

  if (event.request.headers.get("origin") !== event.url.origin) throw error(403, "Invalid origin");
  let allowed: boolean;
  try { allowed = (await platform.RATE_LIMITER_IMAGE.limit({ key: `licensed-photo:${user.id}` })).success; }
  catch { throw error(503, "Photo quota unavailable"); }
  if (!allowed) throw error(429, "Photo upload rate exceeded");
  const length = Number(event.request.headers.get("content-length"));
  if (length > 11 * 1024 * 1024) throw error(413, "Upload too large");
  const form = await event.request.formData();
  const entityType = form.get("entity_type");
  const entityId = form.get("entity_id");
  const file = form.get("file");
  const raw = form.get("evidence");
  if (entityType !== "hike" && entityType !== "camping_site" && entityType !== "backpacking") throw error(400, "Invalid target type");
  if (typeof entityId !== "string" || !isValidUuid(entityId) || !(file instanceof File) ||
    typeof raw !== "string" || raw.length > 10000) throw error(400, "Invalid photo submission");
  let evidence: unknown;
  try { evidence = JSON.parse(raw); } catch { throw error(400, "Invalid rights evidence"); }
  const decoder = platform.IMAGES;
  return json(await submitLicensedPhoto({ entityType, entityId, file, evidence, user, decoder }), { status: 201 });
};
