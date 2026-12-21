import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { requireAdmin } from "$lib/auth/middleware";
import { reviewLicensedPhoto } from "$lib/server/photo-moderation";
import { isValidUuid } from "$lib/utils/uuid";

export const PUT: RequestHandler = async (event) => {
  const admin = requireAdmin(event);
  if (event.request.headers.get("origin") !== event.url.origin) throw error(403, "Invalid origin");
  if (!isValidUuid(event.params.id)) throw error(400, "Invalid photo ID");
  const body = await event.request.json();
  if (!body || (body.status !== "approved" && body.status !== "rejected")) throw error(400, "Invalid review decision");
  await reviewLicensedPhoto(event.params.id, admin.id, body.status,
    typeof body.reason === "string" ? body.reason : "", body.confirmedRights === true, event.url.origin);
  return json({ success: true });
};
