type Viewer = { id: string; role: "admin" | "member" } | null;
type Listing = { createdBy: string | null; status: "pending" | "approved" | "rejected" };

/** Files are public once the listing is approved; before that, only admins and the pending owner. */
export function canReadListingFiles(listing: Listing | null | undefined, viewer: Viewer): boolean {
  if (!listing) return false;
  return (
    listing.status === "approved" ||
    viewer?.role === "admin" ||
    (listing.status === "pending" && viewer?.id === listing.createdBy)
  );
}

/**
 * The edit form doubles as the "Suggest Edit" form, so any member may open it for an
 * approved listing. Otherwise only the owner and admins may.
 */
export function canOpenListingEdit(listing: Listing | null | undefined, viewer: Viewer): boolean {
  if (!listing || !viewer) return false;
  return (
    listing.status === "approved" || viewer.role === "admin" || viewer.id === listing.createdBy
  );
}
