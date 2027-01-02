<script lang="ts">
  import type { PageData } from "./$types";
  import { Printer, ArrowLeft } from "lucide-svelte";
  import { programGuidance } from "$lib/program-levels";
  import { tripSheetFacts } from "$lib/trip-sheet";

  export let data: PageData;

  $: listing = data.listing;
  $: address = listing.address;
  $: guidance = programGuidance(data.kind, listing);
  $: facts = tripSheetFacts(data.kind, listing);
  $: location = address
    ? [address.address, address.city, address.state, address.postalCode].filter(Boolean).join(", ")
    : "";
  $: hasCoordinates = address?.latitude != null && address?.longitude != null;

  const blanks = [
    "Trip date(s)",
    "Unit",
    "Leader in charge and phone",
    "Second registered adult (21 or older) and phone",
    "Meeting time and place",
    "Expected return",
    "Emergency contact at home",
    "Nearest hospital",
    "Weather forecast",
  ];

  const checklist = [
    "Two registered adult leaders are attending",
    "Permission slips collected",
    "Annual Health and Medical Records on hand",
    "First aid kit packed and a trained person attending",
    "Permits and reservations confirmed",
    "Weather checked the day before",
    "Buddy pairs assigned",
    "Trip plan left with someone who is not going",
  ];
</script>

<svelte:head>
  <title>Trip sheet: {listing.name} - Adventure Spark</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="trip-sheet max-w-3xl mx-auto px-4 sm:px-8 py-8 text-stone-900">
  <div class="print:hidden flex items-center justify-between gap-4 mb-6">
    <a
      href={data.listingPath}
      class="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700"
    >
      <ArrowLeft size={16} /> Back to listing
    </a>
    <button
      type="button"
      on:click={() => window.print()}
      class="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold bg-emerald-400 hover:bg-emerald-300 text-stone-950"
    >
      <Printer size={16} /> Print
    </button>
  </div>

  <p class="text-xs font-bold uppercase tracking-widest text-stone-500">Trip sheet</p>
  <h1 class="text-3xl font-black mb-1">{listing.name}</h1>
  {#if location}
    <p class="text-sm text-stone-600">{location}</p>
  {/if}
  {#if hasCoordinates}
    <p class="text-sm text-stone-600">
      {address.latitude}, {address.longitude} ·
      <a
        class="underline"
        href="https://www.google.com/maps/dir/?api=1&destination={address.latitude},{address.longitude}"
        target="_blank"
        rel="noopener noreferrer">Directions</a
      >
    </p>
  {/if}

  <section class="mt-5 print:mt-3 border border-stone-300 rounded-lg p-4 break-inside-avoid">
    <h2 class="text-sm font-bold uppercase tracking-widest text-stone-500 mb-1">Who can go</h2>
    <p class="font-bold">{guidance.who}</p>
    <p class="text-sm text-stone-600">{guidance.note}</p>
  </section>

  {#if facts.length > 0}
    <section class="mt-5">
      <h2 class="text-sm font-bold uppercase tracking-widest text-stone-500 mb-2">Details</h2>
      <dl class="grid grid-cols-2 print:grid-cols-3 gap-x-6 gap-y-2 text-sm">
        {#each facts as fact (fact.label)}
          <div class="break-inside-avoid">
            <dt class="font-bold">{fact.label}</dt>
            <dd class="text-stone-700 whitespace-pre-line">{fact.value}</dd>
          </div>
        {/each}
      </dl>
    </section>
  {/if}

  <section class="mt-6 print:mt-3 break-inside-avoid">
    <h2 class="text-sm font-bold uppercase tracking-widest text-stone-500 mb-2">Outing plan</h2>
    {#each blanks as blank (blank)}
      <div class="flex items-end gap-3 h-9 print:h-7 text-sm">
        <span class="shrink-0">{blank}:</span>
        <span class="flex-1 border-b border-stone-400"></span>
      </div>
    {/each}
  </section>

  <section class="mt-6 print:mt-3 break-inside-avoid">
    <h2 class="text-sm font-bold uppercase tracking-widest text-stone-500 mb-2">
      Before you leave
    </h2>
    <ul class="space-y-1.5 print:space-y-0 print:columns-2 text-sm">
      {#each checklist as item (item)}
        <li class="flex items-center gap-2">
          <span class="inline-block w-4 h-4 border border-stone-500 rounded-sm shrink-0"></span>
          {item}
        </li>
      {/each}
    </ul>
  </section>

  <p class="mt-6 text-xs text-stone-500">
    Listing details are shared by members and may be out of date. Check them, and the current Guide
    to Safe Scouting, before you go. Adventure Spark is independent and is not endorsed by Scouting
    America.
  </p>
</div>

<style>
  @media print {
    @page {
      margin: 0.5in;
    }

    :global(nav),
    :global(footer),
    :global(.adsbygoogle),
    :global([id^="termly"]),
    :global([class^="termly"]) {
      display: none !important;
    }

    .trip-sheet {
      max-width: none;
      padding: 0;
    }
  }
</style>
