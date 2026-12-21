type Viewer = { id: string; role: "admin" | "member" } | null;
type Listing = { createdBy: string; status: "pending" | "approved" | "rejected" };

/** Public file metadata corresponds to an approved parent; only humans see private metadata. */
export function canReadListingFiles(listing: Listing | null | undefined, viewer: Viewer): boolean {
  if (!listing) return false;
  return listing.status === "approved" || viewer?.role === "admin" ||
    (listing.status === "pending" && viewer?.id === listing.createdBy);
}

export function canOpenListingEdit(listing: Listing | null | undefined, viewer: Viewer): boolean {
  // Existing edit forms are suggestion forms for members, so only approved listings are visible.
  return !!listing && !!viewer && (viewer.role === "admin" || listing.status === "approved");
}
