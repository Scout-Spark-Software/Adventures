<script lang="ts">
  import type { PageData, ActionData } from "./$types";
  export let data: PageData;
  export let form: ActionData;

</script>

<svelte:head><title>Review research | Adventure Spark</title></svelte:head>
<div class="mx-auto max-w-3xl px-5 py-10 text-stone-200 space-y-6">
  <a class="text-amber-300 underline" href="/admin/moderation">Moderation queue</a>
  <header>
    <p class="text-sm text-stone-400">{data.agentName} · {data.entityType.replace("_", " ")} · Run {data.runId}</p>
    <h1 class="text-2xl font-semibold">{data.title}</h1>
  </header>
  {#if data.original}
    <h2 class="font-semibold">Value when submitted</h2>
    <pre class="whitespace-pre-wrap break-words text-sm">{JSON.stringify(data.original, null, 2)}</pre>
  {/if}
  {#each data.claims as claim (claim.field)}
    <section class="space-y-3 rounded-xl border border-white/15 p-4">
      <h2 class="font-semibold">{claim.field}</h2>
      <pre class="whitespace-pre-wrap break-words">{JSON.stringify(claim.value, null, 2)}</pre>
      {#each claim.sources as source}
        <div class="border-t border-white/10 pt-3 text-sm">
          {#if source.url}
            <a href={source.url} target="_blank" rel="noopener noreferrer" class="text-amber-300 underline break-words">{source.pageTitle}</a>
            <p class="text-stone-400 break-all">{source.url}</p>
          {/if}
          <p>{source.organization} · Checked {source.verifiedAt}</p>
          <blockquote class="mt-2 border-l-2 border-white/20 pl-3 break-words">{source.excerpt}</blockquote>
        </div>
      {/each}
    </section>
  {/each}
  {#if data.operation === "create"}
    <section>
      <h2 class="font-semibold">Possible duplicates</h2>
      <p class="text-sm text-stone-400">Up to ten matches by name or within 500 meters.</p>
      {#each data.candidates as match (match.id)}
        <p class="mt-2">{match.name} · {match.city} · {match.state}
          {match.sameName ? " · Same name" : ""}{match.meters != null ? " · " + match.meters + " m away" : ""}</p>
      {:else}<p>No matches found.</p>{/each}
    </section>
  {/if}
  {#if data.stale}<p role="alert" class="text-amber-200">The listing changed or is unavailable. Request a fresh proposal.</p>{/if}
  {#if data.blockers.length}<p role="alert" class="text-amber-200">Missing required evidence for {data.blockers.join(", ")}.</p>{/if}
  {#if form?.message}<p role="alert" class="text-red-300">{form.message}</p>{/if}
  <form method="POST" class="space-y-4">
    <input type="hidden" name="hash" value={data.hash} />
    <label class="block"><input name="sources" type="checkbox" required /> I checked every claim against its source.</label>
    {#if data.operation === "create"}
      <label class="block"><input name="duplicates" type="checkbox" required /> I confirmed this is a distinct listing.</label>
    {/if}
    <button type="submit" name="decision" value="approve" disabled={data.stale || data.blockers.length > 0} class="rounded-lg bg-emerald-700 px-4 py-2 disabled:opacity-40">
      {data.operation === "create" ? "Approve and publish listing" : "Approve and apply edit"}
    </button>
  </form>
  <form method="POST" class="space-y-3">
    <label class="block">Rejection reason
      <textarea name="reason" class="block w-full rounded text-stone-900" maxlength="1000" required></textarea>
    </label>
    <button type="submit" name="decision" value="reject" class="rounded-lg bg-red-800 px-4 py-2 disabled:opacity-40">Reject proposal</button>
  </form>
</div>
