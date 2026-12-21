import { error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { requireAdmin } from "$lib/auth/middleware";
import { readLicensedPhoto } from "$lib/server/photo-moderation";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async (event) => {
  requireAdmin(event);
  if (!isValidUuid(event.params.id)) throw error(404, "Photo not found");
  return readLicensedPhoto(event.params.id, true);
};
