<script lang="ts">
  import { ChevronRight, ExternalLink, CircleAlert } from "lucide-svelte";
  import type { PageData } from "./$types";
  import { invalidateAll } from "$app/navigation";

  function entityUrl(item: { entityType: string; entity?: { slug?: string } | null }) {
    const slug = item.entity?.slug;
    if (!slug) return null;
    if (item.entityType === "hike") return `/hikes/${encodeURIComponent(slug)}`;
    if (item.entityType === "camping_site") return `/camping/${encodeURIComponent(slug)}`;
    if (item.entityType === "backpacking") return `/backpacking/${encodeURIComponent(slug)}`;
    return null;
  }

  function apiUrl(item: { entityType: string; entity?: { slug?: string } | null }) {
    const slug = item.entity?.slug;
    if (!slug) return null;
    if (item.entityType === "hike") return `/api/hikes/${encodeURIComponent(slug)}`;
    if (item.entityType === "camping_site") return `/api/camping-sites/${encodeURIComponent(slug)}`;
    if (item.entityType === "backpacking") return `/api/backpacking/${encodeURIComponent(slug)}`;
    return null;
  }

  function formatAlterationValue(value: string | null | undefined, field: string) {
    if (value === null || value === undefined || value === "") return "Not set";
    if (field === "location") {
      try {
        const parsed = JSON.parse(value);
        const location = "location" in parsed ? parsed.location : parsed;
        if (!location) return "Not set";
        return [
          [location.address, location.city, location.state, location.postalCode, location.country]
            .filter(Boolean).join(", "),
          location.latitude != null && location.longitude != null
            ? `${location.latitude}, ${location.longitude}` : null,
        ].filter(Boolean).join("\n") || "Not set";
      } catch {
        return value;
      }
    }
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return JSON.stringify(parsed, null, 2);
    } catch {
      // Plain text values are not JSON.
    }
    return value;
  }

  export let data: PageData;

  let rightsConfirmed: Record<string, boolean> = {};
  let photoReasons: Record<string, string> = {};
  let photoBusy = false;
  let photoError = "";
  async function reviewPhoto(id: string, status: "approved" | "rejected") {
    if (photoBusy) return;
    photoBusy = true;
    photoError = "";
    try {
      const res = await fetch(`/api/licensed-photos/${id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, confirmedRights: rightsConfirmed[id] === true, reason: photoReasons[id] ?? "" })
      });
      if (!res.ok) throw new Error((await res.json()).message ?? "Photo review failed");
      await invalidateAll();
    } catch (cause) {
      photoError = cause instanceof Error ? cause.message : "Photo review failed";
    } finally { photoBusy = false; }
  }

  let processingItems = new Set<string>();
  let errors = new Map<string, string>();

  function itemKey(entityType: string, entityId: string) {
    return `${entityType}:${entityId}`;
  }

  function pruneErrors() {
    if (!data.queue) return;
    const activeKeys = new Set(
      data.queue.map((item: { entityType: string; entityId: string }) =>
        itemKey(item.entityType, item.entityId)
      )
    );
    for (const key of errors.keys()) {
      if (!activeKeys.has(key)) {
        errors.delete(key);
      }
    }
    errors = errors;
  }

  async function deleteItem(entityType: string, entityId: string, slug: string, name: string) {
    if (!confirm(`Permanently delete "${name}" and all its images? This cannot be undone.`)) return;

    const key = itemKey(entityType, entityId);
    if (processingItems.has(key)) return;

    const endpoint = apiUrl({ entityType, entity: { slug } });
    if (!endpoint) return;

    processingItems.add(key);
    processingItems = processingItems;
    errors.delete(key);
    errors = errors;

    try {
      const response = await fetch(endpoint, { method: "DELETE" });

      if (!response.ok) {
        const err = await response.json();
        errors.set(key, `Failed to delete: ${err.message || "Unknown error"}`);
        errors = errors;
        return;
      }

      await invalidateAll();
      pruneErrors();
    } catch (err) {
      console.error("Failed to delete item:", err);
      errors.set(key, "Failed to delete item. Please try again.");
      errors = errors;
    } finally {
      processingItems.delete(key);
      processingItems = processingItems;
    }
  }

  async function moderateItem(
    entityType: string,
    entityId: string,
    status: "approved" | "rejected",
    expectedUpdatedAt?: string
  ) {
    const action = status === "approved" ? "approve" : "reject";
    if (!confirm(`Are you sure you want to ${action} this item?`)) return;

    const key = itemKey(entityType, entityId);
    if (processingItems.has(key)) return;

    processingItems.add(key);
    processingItems = processingItems;
    errors.delete(key);
    errors = errors;

    try {
      const response = await fetch("/api/moderation", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType, entityId, status, expectedUpdatedAt }),
      });

      if (!response.ok) {
        const error = await response.json();
        errors.set(key, `Failed to ${action}: ${error.message || "Unknown error"}`);
        errors = errors;
        return;
      }

      await invalidateAll();
      pruneErrors();
    } catch (error) {
      console.error(`Failed to ${action} item:`, error);
      errors.set(key, `Failed to ${action} item. Please try again.`);
      errors = errors;
    } finally {
      processingItems.delete(key);
      processingItems = processingItems;
    }
  }

  function entityTypeLabel(entityType: string) {
    if (entityType === "hike") return "Hike";
    if (entityType === "camping_site") return "Camping Site";
    if (entityType === "backpacking") return "Backpacking";
    return "Alteration";
  }

  function entityTypeColor(entityType: string) {
    if (entityType === "hike") return "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
    if (entityType === "camping_site") return "bg-sky-500/20 text-sky-300 border-sky-500/30";
    if (entityType === "backpacking") return "bg-amber-500/20 text-amber-300 border-amber-500/30";
    return "bg-stone-500/20 text-stone-300 border-stone-500/30";
  }
</script>

<svelte:head>
  <title>Moderation Queue - Adventure Spark</title>
</svelte:head>

<div class="grain"></div>

<div class="relative z-10 min-h-screen pt-10 pb-16">
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
    <!-- Breadcrumb -->
    <nav class="flex items-center gap-1.5 text-sm mb-6">
      <a href="/admin" class="text-stone-400 hover:text-stone-200 transition-colors">Admin</a>
      <ChevronRight size={14} class="text-stone-600" />
      <span class="text-stone-200 font-medium">Moderation Queue</span>
    </nav>

    <div class="flex items-center gap-3 mb-8">
      <div class="p-2.5 bg-amber-500/15 border border-amber-500/25 rounded-xl">
        <CircleAlert size={20} class="text-amber-400" />
      </div>
      <div>
        <h1 class="text-2xl font-bold text-stone-100">Moderation Queue</h1>
        <p class="text-sm text-stone-400">
          {data.queue?.length ?? 0} item{data.queue?.length !== 1 ? "s" : ""} pending review
        </p>
      </div>
    </div>

    {#if data.research.length}
      <section class="mb-8 text-stone-200">
        <h2 class="mb-3 text-lg font-semibold">AI research awaiting review</h2>
        {#each data.research as item (item.id)}
          <a class="block rounded-lg border border-white/10 p-4 mb-2 hover:bg-white/10" href={`/admin/moderation/research/${item.id}`}>
            <span class="text-amber-300 underline">{item.name ?? "Proposed edit"}</span>
            <span class="text-sm"> · {item.entityType.replace("_", " ")} · Run {item.runId}</span>
          </a>
        {/each}
      </section>
    {/if}
    {#if data.photoWorkflowEnabled}
      <section class="mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-stone-100">Licensed photos ({data.photos.length})</h2>
        {#if photoError}<p role="alert" class="text-red-300">{photoError}</p>{/if}
        {#each data.photos as photo (photo.id)}
          <article class="bg-white/5 border border-white/10 rounded-xl p-5 space-y-3 text-stone-200">
            <h3 class="font-semibold">{photo.targetName} · {photo.targetStatus ?? "missing"}</h3>
            <img src={`/api/licensed-photos/${photo.id}/preview`} alt="Privately staged photo" loading="lazy" class="max-h-64 rounded object-contain" />
            <dl class="text-sm space-y-1">
              <dt class="font-semibold">Creator / rights holder</dt><dd>{photo.creator} / {photo.rightsHolder}</dd>
              <dt class="font-semibold">License / verified date</dt><dd>{photo.license} · {photo.verifiedAt}</dd>
              <dt class="font-semibold">Attribution</dt><dd>{photo.attribution}</dd>
              <dt class="font-semibold">Evidence</dt>
              <dd class="flex flex-wrap gap-3">
                <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" class="underline">Original source</a>
                <a href={photo.licenseEvidenceUrl} target="_blank" rel="noopener noreferrer" class="underline">License evidence</a>
              </dd>
            </dl>
            <label class="flex gap-2 items-start text-sm"><input type="checkbox" bind:checked={rightsConfirmed[photo.id]} /> I checked the original source, rights holder, license terms, and attribution; this image may be reused here.</label>
            <button type="button" class="rounded bg-emerald-700 px-3 py-2 disabled:opacity-50" disabled={photoBusy || !rightsConfirmed[photo.id] || photo.targetStatus !== "approved"} on:click={() => reviewPhoto(photo.id, "approved")}>Approve photo</button>
            <label class="block text-sm">Rejection reason
              <input class="block w-full rounded text-gray-900" maxlength="1000" bind:value={photoReasons[photo.id]} placeholder="Explain why the photo cannot be used" />
            </label>
            <button type="button" class="rounded bg-red-800 px-3 py-2 disabled:opacity-50" disabled={photoBusy || !photoReasons[photo.id]?.trim()} on:click={() => reviewPhoto(photo.id, "rejected")}>Reject photo</button>
          </article>
        {:else}
          <p class="text-sm text-stone-400">No photos awaiting review.</p>
        {/each}
      </section>
    {/if}

    {#if data.queue && data.queue.length > 0}
      <div class="space-y-4">
        {#each data.queue as item (item.entityId)}
          {@const key = itemKey(item.entityType, item.entityId)}
          {@const url = entityUrl(item)}
          <div class="bg-white/5 border border-white/10 backdrop-blur-sm rounded-xl p-5">
            <div class="flex items-start justify-between gap-4 mb-4">
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap mb-2">
                  <span
                    class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border {entityTypeColor(
                      item.entityType
                    )}"
                  >
                    {entityTypeLabel(item.entityType)}
                  </span>
                  <span class="text-xs text-stone-500">
                    {new Date(item.createdAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                </div>
                {#if item.entity}
                  <div class="flex items-center gap-2">
                    {#if url}
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-lg font-bold text-stone-100 hover:text-emerald-300 transition-colors truncate"
                      >
                        {item.entity.name || `Alteration for ${item.entity.fieldName}`}
                      </a>
                      <ExternalLink size={14} class="shrink-0 text-stone-500" />
                    {:else}
                      <h3 class="text-lg font-bold text-stone-100 truncate">
                        {item.entity.name || `Alteration for ${item.entity.fieldName}`}
                      </h3>
                    {/if}
                  </div>
                {/if}
              </div>

              <!-- Action buttons -->
              <div class="flex shrink-0 items-center gap-2">
                <button
                  on:click={() => moderateItem(item.entityType, item.entityId, "approved", item.entity?.updatedAt)}
                  disabled={processingItems.has(key)}
                  class="inline-flex items-center px-4 py-1.5 text-sm font-semibold rounded-lg text-emerald-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {processingItems.has(key) ? "..." : "Approve"}
                </button>
                <button
                  on:click={() => moderateItem(item.entityType, item.entityId, "rejected", item.entity?.updatedAt)}
                  disabled={processingItems.has(key)}
                  class="inline-flex items-center px-4 py-1.5 text-sm font-semibold rounded-lg text-red-950 bg-red-400 hover:bg-red-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {processingItems.has(key) ? "..." : "Reject"}
                </button>
                {#if data.userRole === "admin" && apiUrl(item)}
                  <button
                    on:click={() =>
                      deleteItem(
                        item.entityType,
                        item.entityId,
                        item.entity?.slug,
                        item.entity?.name ?? item.entityId
                      )}
                    disabled={processingItems.has(key)}
                    class="inline-flex items-center px-3 py-1.5 text-sm font-medium rounded-lg border border-white/10 text-stone-400 hover:text-red-300 hover:border-red-500/40 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    title="Delete permanently"
                  >
                    Delete
                  </button>
                {/if}
              </div>
            </div>

            {#if item.entity && item.entityType === "alteration"}
              <div class="mb-4 rounded-lg border border-white/10 bg-black/10 p-4">
                {#if item.target}
                  <a
                    href={entityUrl({ entityType: item.target.entityType, entity: item.target })}
                    class="text-emerald-300 hover:underline text-sm font-medium"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{item.target.name} <ExternalLink size={12} class="inline" /></a>
                {:else}
                  <p class="text-amber-300 text-sm">Target listing is missing or invalid.</p>
                {/if}
                <p class="mt-2 text-xs uppercase tracking-wide text-stone-400">{item.entity.fieldName}</p>
                <div class="mt-2 grid gap-3 sm:grid-cols-2">
                  <div>
                    <p class="mb-1 text-xs text-stone-400">Recorded value</p>
                    <p class="whitespace-pre-wrap break-words text-sm text-stone-300">{formatAlterationValue(item.entity.oldValue, item.entity.fieldName)}</p>
                  </div>
                  <div>
                    <p class="mb-1 text-xs text-emerald-300">Proposed value</p>
                    <p class="whitespace-pre-wrap break-words text-sm text-stone-100">{formatAlterationValue(item.entity.newValue, item.entity.fieldName)}</p>
                  </div>
                </div>
                {#if item.entity.reason}
                  <p class="mt-3 text-xs text-stone-400">Reason</p>
                  <p class="whitespace-pre-wrap break-words text-sm text-stone-300">{item.entity.reason}</p>
                {/if}
              </div>
            {/if}

            {#if item.entity}
              <!-- Metadata pills -->
              <div class="flex flex-wrap gap-2 mb-3">
                {#if item.entityType === "hike"}
                  {#if item.entity.difficulty}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-300 capitalize"
                    >
                      {item.entity.difficulty.replace("_", " ")}
                    </span>
                  {/if}
                  {#if item.entity.distance}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400"
                    >
                      {item.entity.distance}
                      {item.entity.distanceUnit ?? "miles"}
                    </span>
                  {/if}
                  {#if item.entity.duration}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400"
                    >
                      {item.entity.duration}
                      {item.entity.durationUnit ?? "hours"}
                    </span>
                  {/if}
                  {#if item.entity.trailType}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400 capitalize"
                    >
                      {item.entity.trailType.replace("_", " ")}
                    </span>
                  {/if}
                {:else if item.entityType === "camping_site"}
                  {#if item.entity.siteType}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-sky-500/15 text-sky-300 capitalize"
                    >
                      {item.entity.siteType.replace("_", " ")}
                    </span>
                  {/if}
                  {#if item.entity.costPerNight}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400"
                    >
                      ${item.entity.costPerNight}/night
                    </span>
                  {/if}
                  {#if item.entity.petPolicy}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400 capitalize"
                    >
                      Pets: {item.entity.petPolicy.replace("_", " ")}
                    </span>
                  {/if}
                {:else if item.entityType === "backpacking"}
                  {#if item.entity.difficulty}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/15 text-amber-300 capitalize"
                    >
                      {item.entity.difficulty.replace("_", " ")}
                    </span>
                  {/if}
                  {#if item.entity.distance}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400"
                    >
                      {item.entity.distance}
                      {item.entity.distanceUnit ?? "miles"}
                    </span>
                  {/if}
                  {#if item.entity.numberOfDays}
                    <span
                      class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-white/5 text-stone-400"
                    >
                      {item.entity.numberOfDays} day{item.entity.numberOfDays !== 1 ? "s" : ""}
                    </span>
                  {/if}
                {/if}
              </div>

              {#if item.entity.description}
                <p class="text-stone-400 text-sm line-clamp-3">{item.entity.description}</p>
              {/if}
            {/if}

            {#if errors.has(key)}
              <div class="mt-3 rounded-lg bg-red-500/10 border border-red-500/25 p-3">
                <p class="text-sm text-red-300">{errors.get(key)}</p>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {:else}
      <div class="text-center py-20">
        <div
          class="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center"
        >
          <CircleAlert size={28} class="text-emerald-500/50" />
        </div>
        <p class="text-stone-400 text-lg font-medium">No listing or member edits pending</p>
        <p class="text-stone-600 text-sm mt-1"></p>
      </div>
    {/if}
    <section class="mt-10">
      <h2 class="text-lg font-semibold text-stone-100 mb-3">Recent moderation audit</h2>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-stone-200 text-left">
          <thead><tr><th class="p-2">Time</th><th class="p-2">Actor</th><th class="p-2">Action</th><th class="p-2">Target</th><th class="p-2">Outcome</th></tr></thead>
          <tbody>
            {#each data.audit as entry (entry.id)}
              <tr class="border-t border-white/10"><td class="p-2 whitespace-nowrap">{new Date(entry.createdAt).toLocaleString()}</td><td class="p-2">{entry.actorKind}</td><td class="p-2">{entry.action}</td><td class="p-2 break-all">{entry.targetType}: {entry.targetId}</td><td class="p-2">{entry.outcome}</td></tr>
            {:else}
              <tr><td colspan="5" class="p-2 text-stone-400">No recorded activity yet.</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  </div>
</div>

<style>
  .grain {
    position: fixed;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    opacity: 0.035;
    background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E");
    background-size: 200px 200px;
  }
</style>

