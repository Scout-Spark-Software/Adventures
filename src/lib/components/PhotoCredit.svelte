<script lang="ts">
  import type { PhotoCredit } from "$lib/photo-credit";

  export let credit: PhotoCredit | null | undefined;
</script>

{#if credit}
  <span class="text-xs">
    Photo:
    {#if credit.sourceUrl}
      <a href={credit.sourceUrl} target="_blank" rel="noopener noreferrer" class="underline"
        >{credit.author ?? "source"}</a
      >
    {:else if credit.author}
      {credit.author}
    {/if}
    {#if credit.license}
      ·
      {#if credit.licenseUrl}
        <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer" class="underline"
          >{credit.license}</a
        >
      {:else}
        {credit.license}
      {/if}
    {/if}
  </span>
{/if}
