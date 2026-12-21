<script lang="ts">
  export let sources: Array<{
    pageTitle: string; url: string; organization: string; verifiedDate: string; fields: string[];
  }> = [];

  function label(field: string) {
    const words = field.replace(/^location\./, "").replace(".", " · ").replace(/([A-Z])/g, " $1").toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
</script>

{#if sources.length}
  <section class="rounded-xl border border-gray-200 bg-white p-5">
    <h2 class="text-lg font-semibold text-gray-900">Sources</h2>
    <ul class="divide-y divide-gray-100">
      {#each sources as source}
        <li class="py-3 text-sm">
          <a class="font-medium text-indigo-700 underline break-words" href={source.url} target="_blank" rel="noopener noreferrer">{source.pageTitle}</a>
          <p class="text-gray-600">{source.organization} · Verified <time datetime={source.verifiedDate}>{source.verifiedDate}</time></p>
          <p class="mt-1 text-gray-800">{source.fields.map(label).join(", ")}</p>
        </li>
      {/each}
    </ul>
  </section>
{/if}
