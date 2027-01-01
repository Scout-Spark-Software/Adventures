<script lang="ts">
  import CompareMap from "./CompareMap.svelte";
  import {
    fieldLabel,
    formatAddress,
    formatFieldValue,
    isListField,
    listDiff,
    milesBetween,
    parseLocation,
    toList,
    toPin,
  } from "$lib/moderation-preview";

  export let alteration: any;
  export let details: any;

  $: field = alteration.fieldName;
  $: isLocation = field === "location";
  $: before = isLocation ? parseLocation(alteration.oldValue) : null;
  $: after = isLocation ? parseLocation(alteration.newValue) : null;
  $: beforePin = toPin(before);
  $: afterPin = toPin(after);
  $: diff = isListField(field)
    ? listDiff(
        toList(alteration.oldValue, details.labels),
        toList(alteration.newValue, details.labels)
      )
    : null;

  function show(value: string | null, location: Record<string, unknown> | null) {
    if (isLocation) {
      const pin = toPin(location);
      return (
        [formatAddress(location), pin && `${pin.latitude}, ${pin.longitude}`]
          .filter(Boolean)
          .join("\n") || "Not set"
      );
    }
    if (isListField(field)) return toList(value, details.labels).join(", ") || "Not set";
    return formatFieldValue(field, value, details.councilNames);
  }
</script>

{#if details.stale}
  <p class="bg-amber-500/10 px-5 py-3 text-sm text-amber-300">
    The listing has changed since this was suggested, so approval will be refused.
  </p>
{:else if details.listing && details.listing.status !== "approved"}
  <p class="bg-amber-500/10 px-5 py-3 text-sm text-amber-300">
    This listing is not published, so the edit cannot be approved.
  </p>
{/if}

<div class="border-b border-white/10 p-5">
  <h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">Reason given</h3>
  <p class="whitespace-pre-wrap break-words text-sm text-stone-200">
    {alteration.reason || "No reason given"}
  </p>
</div>

<div class="border-b border-white/10 p-5">
  <h3 class="mb-3 text-xs font-semibold uppercase tracking-widest text-stone-400">
    {fieldLabel(field)}
  </h3>
  <div class="grid gap-3 sm:grid-cols-2">
    <div class="min-w-0 rounded-lg border border-white/10 p-4">
      <p class="mb-1 text-xs text-stone-400">When suggested</p>
      <p class="whitespace-pre-wrap break-words text-sm text-stone-300">
        {show(alteration.oldValue, before)}
      </p>
    </div>
    <div class="min-w-0 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
      <p class="mb-1 text-xs text-emerald-300">Proposed</p>
      <p class="whitespace-pre-wrap break-words text-sm text-stone-100">
        {show(alteration.newValue, after)}
      </p>
    </div>
  </div>
  {#if diff}
    <div class="mt-3 flex flex-wrap gap-2">
      {#each diff.kept as item, i (i)}
        <span class="rounded-full bg-white/10 px-3 py-0.5 text-xs text-stone-200">{item}</span>
      {/each}
      {#each diff.added as item, i (i)}
        <span class="rounded-full bg-emerald-500/20 px-3 py-0.5 text-xs text-emerald-300">
          + {item}
        </span>
      {/each}
      {#each diff.removed as item, i (i)}
        <span class="rounded-full bg-red-500/20 px-3 py-0.5 text-xs text-red-300 line-through">
          − {item}
        </span>
      {/each}
    </div>
  {/if}
</div>

{#if beforePin || afterPin}
  <div class="p-5">
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">
      {beforePin && afterPin
        ? `Map · ${milesBetween(beforePin, afterPin).toFixed(1)} miles apart`
        : "Map"}
    </h3>
    <div class="text-stone-900">
      <CompareMap current={beforePin} proposed={afterPin} />
    </div>
  </div>
{/if}
