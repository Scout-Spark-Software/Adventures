import { error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { readLicensedPhoto } from "$lib/server/photo-moderation";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async ({ params }) => {
  if (!isValidUuid(params.id)) throw error(404, "Photo not found");
  return readLicensedPhoto(params.id, false);
};
