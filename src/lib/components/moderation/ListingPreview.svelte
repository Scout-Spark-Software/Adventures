<script lang="ts">
  import LocationMap from "$lib/components/LocationMap.svelte";
  import WaypointMap from "$lib/components/WaypointMap.svelte";
  import PhotoGrid from "./PhotoGrid.svelte";
  import {
    formatAddress,
    listingChips,
    listingFacts,
    listingGaps,
    toPin,
  } from "$lib/moderation-preview";

  export let type: string;
  export let details: any;

  $: listing = details.listing;
  $: pin = toPin(details.address);
  $: facts = listingFacts(type, listing, details.councilNames);
  $: chips = listingChips(type, listing, details.labels);
  $: images = details.photos.filter((file: any) => file.fileType === "image");
  $: gaps = listingGaps(facts, listing, images.length, pin);
  $: waypoints = Array.isArray(listing.waypoints) ? listing.waypoints : [];
</script>

{#if gaps.length > 0}
  <p class="bg-amber-500/10 px-5 py-3 text-sm text-amber-300">
    Check before approving. Not provided: {gaps.join(", ")}.
  </p>
{/if}

<div class="border-b border-white/10 p-5">
  <PhotoGrid files={details.photos} />
</div>

<div class="grid gap-5 border-b border-white/10 p-5 md:grid-cols-2">
  <div class="min-w-0">
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">Location</h3>
    {#if pin}
      <div class="text-stone-900">
        <LocationMap latitude={pin.latitude} longitude={pin.longitude} height="240px" />
      </div>
    {/if}
    <p class="mt-2 text-sm text-stone-200">{formatAddress(details.address) ?? "No address"}</p>
    {#if pin}
      <p class="text-xs text-stone-400">
        {pin.latitude}, {pin.longitude} ·
        <a
          href="https://www.google.com/maps/search/?api=1&query={pin.latitude},{pin.longitude}"
          target="_blank"
          rel="noopener noreferrer"
          class="text-emerald-300 hover:underline">Google Maps</a
        >
      </p>
    {/if}
  </div>
  <div class="min-w-0">
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">Description</h3>
    <p class="whitespace-pre-wrap break-words text-sm text-stone-200">
      {listing.description || "No description"}
    </p>
  </div>
</div>

{#if waypoints.length > 0}
  <div class="border-b border-white/10 p-5">
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">
      Route ({waypoints.length} waypoints)
    </h3>
    <WaypointMap
      {waypoints}
      referenceLat={pin?.latitude ?? null}
      referenceLng={pin?.longitude ?? null}
      height="300px"
    />
  </div>
{/if}

<div class="border-b border-white/10 p-5">
  <h3 class="mb-3 text-xs font-semibold uppercase tracking-widest text-stone-400">Details</h3>
  <dl class="grid grid-cols-2 gap-3 lg:grid-cols-3">
    {#each facts as fact (fact.label)}
      <div class="min-w-0">
        <dt class="text-xs text-stone-500">{fact.label}</dt>
        <dd
          class="whitespace-pre-wrap break-words text-sm {fact.value === null
            ? 'text-amber-300'
            : 'font-semibold text-stone-100'}"
        >
          {fact.value ?? "Not provided"}
        </dd>
      </div>
    {/each}
  </dl>
</div>

{#each chips as group (group.title)}
  <div class="p-5">
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">
      {group.title}
    </h3>
    <div class="flex flex-wrap gap-2">
      {#each group.items as item, i (i)}
        <span class="rounded-full bg-white/10 px-3 py-0.5 text-xs text-stone-200">{item}</span>
      {/each}
    </div>
  </div>
{/each}
