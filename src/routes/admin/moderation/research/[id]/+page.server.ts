import { error, fail, isHttpError, redirect } from "@sveltejs/kit";
import { and, eq } from "drizzle-orm";
import { requireModerator } from "$lib/auth/middleware";
import { db } from "$lib/db";
import { aiAgents, aiSubmissions } from "$lib/db/schemas";
import { getReviewListing } from "$lib/server/review-moderation";
import { duplicateCandidates } from "$lib/server/agents/duplicates";
import { factualFields, materializationBlockers } from "$lib/server/agents/proposal";
import { isEvidenceUrl } from "$lib/server/agents/evidence";
import { approveAgentProposal } from "$lib/server/agents/approve-new-proposal";
import { rejectAgentProposal } from "$lib/server/agents/submissions";
import { isValidUuid } from "$lib/utils/uuid";
import type { PageServerLoad, Actions } from "./$types";

export const load: PageServerLoad = async (event) => {
  requireModerator(event);
  event.setHeaders({ "Cache-Control": "private, no-store" });
  if (!isValidUuid(event.params.id)) throw error(404, "Proposal not found");
  const draft = await db.query.aiSubmissions.findFirst({
    where: and(eq(aiSubmissions.id, event.params.id), eq(aiSubmissions.status, "pending")),
  });
  if (!draft) throw error(404, "Proposal is no longer pending");
  const agent = await db.query.aiAgents.findFirst({
    columns: { name: true }, where: eq(aiAgents.id, draft.agentId),
  });
  const existing = draft.targetId ? await getReviewListing(draft.entityType, draft.targetId) : null;
  const stale = draft.operation === "alter" && (existing?.status !== "approved" ||
    existing.updatedAt.toISOString() !== draft.expectedUpdatedAt?.toISOString());
  const evidence = draft.evidence.map(item => ({ ...item, url: isEvidenceUrl(item.url) ? item.url : "" }));
  return {
    agentName: agent?.name ?? "Unknown agent",
    title: existing?.name ?? String(draft.fields.name ?? "Missing target"), operation: draft.operation,
    entityType: draft.entityType, runId: draft.runId, hash: draft.requestHash,
    blockers: materializationBlockers(draft), stale, original: draft.observedValue,
    claims: Object.entries(factualFields(draft.fields)).map(([field, value]) => ({
      field, value, sources: evidence.filter(item => item.fields.includes(field)),
    })),
    candidates: draft.operation === "create" ? await duplicateCandidates(draft) : [],
  };
};

export const actions: Actions = {
  default: async (event) => {
    const reviewer = requireModerator(event);
    if (!isValidUuid(event.params.id)) throw error(404, "Proposal not found");
    if (event.request.headers.get("origin") !== event.url.origin) throw error(403, "Invalid origin");
    const form = await event.request.formData();
    try {
      if (form.get("decision") === "approve") {
        await approveAgentProposal(event.params.id, reviewer.id, String(form.get("hash") ?? ""),
          form.get("sources") === "on", form.get("duplicates") === "on");
      } else if (form.get("decision") === "reject") {
        await rejectAgentProposal(event.params.id, reviewer.id, String(form.get("reason") ?? ""));
      } else return fail(400, { message: "Choose a decision" });
    } catch (cause) {
      if (isHttpError(cause)) return fail(cause.status, { message: cause.body.message });
      throw cause;
    }
    throw redirect(303, "/admin/moderation");
  },
};
