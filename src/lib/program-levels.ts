/**
 * Which Scouting America program levels may do a listing's activity, following the
 * Age-Appropriate Guidelines for Scouting Activities (form 680-685) and the Guide to
 * Safe Scouting. Summaries in our own words; leaders still check the current rules.
 */
export type ListingKind = "hike" | "camping_site" | "backpacking";

export interface ProgramGuidance {
  /** Short answer to "who can do this?" */
  who: string;
  /** What a leader needs to know before planning it. */
  note: string;
}

export function programGuidance(
  kind: ListingKind,
  listing: {
    cubCampingApproved?: boolean | null;
    duration?: string | null;
    durationUnit?: string | null;
  } = {}
): ProgramGuidance {
  if (kind === "backpacking") {
    return {
      who: "Scouts BSA, Venturing and Sea Scouts",
      note: "Overnight backcountry backpacking is not a Cub Scout activity.",
    };
  }

  if (kind === "camping_site") {
    return listing.cubCampingApproved
      ? {
          who: "All levels, including Cub Scouts",
          note: "Marked as council-approved for Cub Scout camping. Confirm with the council before booking. Cub campouts are limited to two nights and need a BALOO-trained leader.",
        }
      : {
          who: "Scouts BSA, Venturing and Sea Scouts",
          note: "Cub Scouts camp only at council-approved locations. This site is not marked as approved, so ask your council.",
        };
  }

  const minutes = Number(listing.duration) * (listing.durationUnit === "minutes" ? 1 : 60);
  const multiDay = minutes >= 24 * 60;
  return multiDay
    ? {
        who: "Scouts BSA, Venturing and Sea Scouts",
        note: "Multi-day hiking is not a Cub Scout activity.",
      }
    : {
        who: "All levels, including Cub Scouts",
        note: "Day hikes are open to every level. Match the distance and terrain to your group.",
      };
}
