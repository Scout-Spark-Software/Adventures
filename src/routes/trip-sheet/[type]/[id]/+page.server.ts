import { error } from "@sveltejs/kit";
import type { PageServerLoad } from "./$types";
import type { ListingKind } from "$lib/program-levels";

const TYPES: Record<string, { kind: ListingKind; api: string }> = {
  hikes: { kind: "hike", api: "/api/hikes" },
  camping: { kind: "camping_site", api: "/api/camping-sites" },
  backpacking: { kind: "backpacking", api: "/api/backpacking" },
};

export const load: PageServerLoad = async ({ params, fetch }) => {
  const type = Object.hasOwn(TYPES, params.type) ? TYPES[params.type] : null;
  if (!type) throw error(404, "Trip sheet not found");

  // The listing API applies the same visibility rules as the detail page.
  const response = await fetch(`${type.api}/${encodeURIComponent(params.id)}`);
  if (!response.ok) throw error(response.status, "Listing not found");

  return {
    kind: type.kind,
    listing: await response.json(),
    listingPath: `/${params.type}/${params.id}`,
  };
};
