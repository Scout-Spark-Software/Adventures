import { canonicalJson, factualFields, type JsonValue, type Proposal } from "./proposal";

export interface ApprovedSourcePlan {
  ordinal: number;
  url: string;
  organization: string;
  pageTitle: string;
  verifiedDate: string;
  excerpt: string;
  claims: Array<{ fieldPath: string; observedValue: Exclude<JsonValue, null> }>;
}

/** Call only with a validated proposal. Source mappings are derived from the exact
 * proposal values, not from agent-provided values or an unrelated current listing. */
export function planApprovedSources(proposal: Proposal): ApprovedSourcePlan[] {
  const claims = factualFields(proposal.fields);
  return proposal.evidence.map((source, ordinal) => ({
    ordinal, url: source.url, organization: source.organization, pageTitle: source.pageTitle,
    verifiedDate: source.verifiedAt, excerpt: source.excerpt,
    claims: source.fields.map(fieldPath => {
      const observedValue = claims[fieldPath];
      if (observedValue == null) throw new Error("Source references a missing fact");
      return { fieldPath, observedValue };
    }),
  }));
}

/** Conservative public eligibility: suppress history after ANY listing-version change
 * until reverification or more granular invalidation is implemented. */
export function matchesCurrentProvenance(
  record: { listingVersion: string; observedValue: JsonValue },
  current: { listingVersion: string; value: JsonValue }
): boolean {
  return record.listingVersion === current.listingVersion &&
    canonicalJson(record.observedValue) === canonicalJson(current.value);
}
