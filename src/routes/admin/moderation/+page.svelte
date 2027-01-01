<script lang="ts">
  import { ChevronRight, ExternalLink, CircleAlert } from "lucide-svelte";
  import type { PageData } from "./$types";
  import { invalidateAll } from "$app/navigation";
  import ListingPreview from "$lib/components/moderation/ListingPreview.svelte";
  import AlterationPreview from "$lib/components/moderation/AlterationPreview.svelte";
  import { fieldLabel } from "$lib/moderation-preview";

  function entityUrl(item: { entityType: string; entity?: { slug?: string } | null }) {
    const slug = item.entity?.slug;
    if (!slug) return null;
    if (item.entityType === "hike") return `/hikes/${slug}`;
    if (item.entityType === "camping_site") return `/camping/${slug}`;
    if (item.entityType === "backpacking") return `/backpacking/${slug}`;
    return null;
  }

  function apiUrl(item: { entityType: string; entity?: { slug?: string } | null }) {
    const slug = item.entity?.slug;
    if (!slug) return null;
    if (item.entityType === "hike") return `/api/hikes/${slug}`;
    if (item.entityType === "camping_site") return `/api/camping-sites/${slug}`;
    if (item.entityType === "backpacking") return `/api/backpacking/${slug}`;
    return null;
  }

  export let data: PageData;

  let processingItems = new Set<string>();
  let errors = new Map<string, string>();

  type Item = PageData["queue"][number];

  let selectedKey: string | null = null;
  let selectedIndex = 0;

  // Stay on the chosen item; once it leaves the queue, move to the one that took its place.
  $: selected = pick(data.queue ?? [], selectedKey);

  function pick(queue: Item[], key: string | null) {
    const found = queue.findIndex((item: Item) => itemKey(item.entityType, item.entityId) === key);
    if (found >= 0) selectedIndex = found;
    return queue[Math.min(selectedIndex, queue.length - 1)] ?? null;
  }

  function itemName(item: Item): string {
    if (item.entityType === "alteration") return item.target?.name ?? "Unknown listing";
    return item.entity?.name ?? "Missing submission";
  }

  function itemLabel(item: Item) {
    if (item.entityType !== "alteration")
      return `New ${entityTypeLabel(item.entityType).toLowerCase()}`;
    return item.entity ? `Edit: ${fieldLabel(item.entity.fieldName).toLowerCase()}` : "Edit";
  }

  function formatDate(value: string) {
    return new Date(value).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  function thumbnail(item: Item): string | null {
    return item.details?.photos.find((file: any) => file.fileType === "image")?.fileUrl ?? null;
  }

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

  async function deleteItem(
    item: { entityType: string; entityId: string; entity?: { slug?: string } | null },
    name: string
  ) {
    const { entityType, entityId } = item;
    if (!confirm(`Permanently delete "${name}" and all its images? This cannot be undone.`)) return;

    const key = itemKey(entityType, entityId);
    if (processingItems.has(key)) return;

    const endpoint = apiUrl(item);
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

<div class="relative z-10 min-h-screen pt-16 pb-16">
  <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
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

    {#if selected}
      {@const key = itemKey(selected.entityType, selected.entityId)}
      {@const url =
        selected.entityType === "alteration"
          ? selected.target &&
            entityUrl({ entityType: selected.target.entityType, entity: selected.target })
          : entityUrl(selected)}
      <div class="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <ul
          class="max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-white/5 lg:max-h-[80vh]"
        >
          {#each data.queue as item (item.id)}
            {@const active = item.id === selected.id}
            <li class="border-b border-white/10 last:border-b-0">
              <button
                type="button"
                aria-current={active ? "true" : undefined}
                on:click={() => (selectedKey = itemKey(item.entityType, item.entityId))}
                class="flex w-full items-center gap-3 p-3 text-left hover:bg-white/5 {active
                  ? 'bg-emerald-500/10'
                  : ''}"
              >
                {#if thumbnail(item)}
                  <img
                    src={thumbnail(item)}
                    alt=""
                    class="h-12 w-12 shrink-0 rounded-lg object-cover"
                  />
                {:else}
                  <span class="h-12 w-12 shrink-0 rounded-lg bg-white/5"></span>
                {/if}
                <span class="min-w-0">
                  <span class="block truncate font-semibold text-stone-100">{itemName(item)}</span>
                  <span
                    class="mr-1 inline-flex rounded-full border px-2 text-xs {entityTypeColor(
                      item.entityType
                    )}">{itemLabel(item)}</span
                  >
                  <span class="text-xs text-stone-500">{formatDate(item.createdAt)}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>

        <section class="min-w-0 rounded-xl border border-white/10 bg-white/5" aria-label="Preview">
          <div
            class="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5"
          >
            <div class="min-w-0">
              <span
                class="inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold {entityTypeColor(
                  selected.entityType
                )}">{itemLabel(selected)}</span
              >
              <h2 class="mt-1 break-words text-2xl font-bold text-stone-100">
                {itemName(selected)}
              </h2>
              <p class="text-xs text-stone-400">
                {selected.entityType === "alteration" ? "Suggested" : "Submitted"} by
                {selected.details?.submitter.name ?? "unknown user"}{selected.details?.submitter
                  .unit
                  ? ` · ${selected.details.submitter.unit}`
                  : ""} · {formatDate(selected.createdAt)}
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              {#if url}
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-stone-300 hover:text-stone-100"
                >
                  Open full page <ExternalLink size={14} />
                </a>
              {/if}
              {#if data.userRole === "admin" && apiUrl(selected)}
                <button
                  on:click={() => selected && deleteItem(selected, itemName(selected))}
                  disabled={processingItems.has(key)}
                  class="inline-flex items-center px-3 py-1.5 text-sm font-medium rounded-lg border border-white/10 text-stone-400 hover:text-red-300 hover:border-red-500/40 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  title="Delete permanently"
                >
                  Delete
                </button>
              {/if}
              <button
                on:click={() =>
                  selected &&
                  moderateItem(
                    selected.entityType,
                    selected.entityId,
                    "rejected",
                    selected.entity?.updatedAt
                  )}
                disabled={processingItems.has(key)}
                class="inline-flex items-center px-4 py-1.5 text-sm font-semibold rounded-lg text-red-950 bg-red-400 hover:bg-red-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {processingItems.has(key) ? "..." : "Reject"}
              </button>
              <button
                on:click={() =>
                  selected &&
                  moderateItem(
                    selected.entityType,
                    selected.entityId,
                    "approved",
                    selected.entity?.updatedAt
                  )}
                disabled={processingItems.has(key)}
                class="inline-flex items-center px-4 py-1.5 text-sm font-semibold rounded-lg text-emerald-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {processingItems.has(key) ? "..." : "Approve"}
              </button>
            </div>
          </div>

          {#if errors.has(key)}
            <div class="m-5 rounded-lg bg-red-500/10 border border-red-500/25 p-3">
              <p class="text-sm text-red-300">{errors.get(key)}</p>
            </div>
          {/if}

          {#key selected.id}
            {#if selected.entityType === "alteration" && selected.entity}
              {#if !selected.target}
                <p class="px-5 py-3 text-sm text-amber-300">
                  Target listing is missing or invalid.
                </p>
              {/if}
              <AlterationPreview alteration={selected.entity} details={selected.details} />
            {:else if selected.entity && selected.details?.listing}
              <ListingPreview type={selected.entityType} details={selected.details} />
            {:else}
              <p class="p-5 text-sm text-amber-300">
                This submission no longer exists. Reject it to clear it from the queue.
              </p>
            {/if}
          {/key}
        </section>
      </div>
    {:else}
      <div class="text-center py-20">
        <div
          class="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center"
        >
          <CircleAlert size={28} class="text-emerald-500/50" />
        </div>
        <p class="text-stone-400 text-lg font-medium">Queue is empty</p>
        <p class="text-stone-600 text-sm mt-1">No items pending moderation.</p>
      </div>
    {/if}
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
