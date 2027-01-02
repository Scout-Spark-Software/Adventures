<script lang="ts">
  import { Users } from "lucide-svelte";
  import { programGuidance, type ListingKind } from "$lib/program-levels";

  export let kind: ListingKind;
  export let listing: Parameters<typeof programGuidance>[1] = {};

  $: guidance = programGuidance(kind, listing);
</script>

<div class="mb-6 flex items-start gap-3 rounded-xl border border-stone-200 bg-white p-4">
  <Users size={18} class="mt-0.5 shrink-0 text-emerald-600" />
  <div>
    <p class="text-sm font-bold text-stone-900">Who can go: {guidance.who}</p>
    <p class="text-sm text-stone-600">{guidance.note}</p>
    <slot />
  </div>
</div>
