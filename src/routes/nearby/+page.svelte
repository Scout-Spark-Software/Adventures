<script lang="ts">
  import { LocateFixed } from "lucide-svelte";
  import ListingMap from "$lib/components/ListingMap.svelte";
  import { rankPlaces, towns, type NearbyKind, type Point } from "$lib/nearby";
  import type { PageData } from "./$types";

  export let data: PageData;

  const KINDS: Record<NearbyKind, { label: string; path: string }> = {
    hike: { label: "Hike", path: "hikes" },
    camping: { label: "Campsite", path: "camping" },
    backpacking: { label: "Backpacking", path: "backpacking" },
  };

  let origin: Point | null = null;
  let originLabel = "";
  let town = "";
  let state = "";
  let kind: NearbyKind | "" = "";
  let locating = false;
  let problem = "";
  // A slow location answer must not replace a town or state picked after asking.
  let lookup = 0;

  $: townList = towns(data.places);
  $: states = [...new Set(data.places.flatMap((p) => (p.state ? [p.state] : [])))].sort();
  $: results = rankPlaces(data.places, { origin, state, kind });
  const COLORS = { hike: "emerald", camping: "indigo", backpacking: "amber" } as const;
  $: markers = results.flatMap((p) =>
    p.latitude === null || p.longitude === null
      ? []
      : [
          {
            id: `${p.kind}/${p.slug}`,
            name: p.name,
            lat: p.latitude,
            lng: p.longitude,
            href: `/${KINDS[p.kind].path}/${p.slug}`,
            color: COLORS[p.kind],
          },
        ]
  );

  function useMyLocation() {
    problem = "";
    if (!navigator.geolocation) {
      problem = "This browser can't share a location. Pick a town or state instead.";
      return;
    }
    locating = true;
    const asked = ++lookup;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (asked !== lookup) return;
        origin = { latitude: coords.latitude, longitude: coords.longitude };
        originLabel = "you";
        town = "";
        state = "";
        locating = false;
      },
      () => {
        if (asked !== lookup) return;
        problem = "We couldn't get your location. Pick a town or state instead.";
        locating = false;
      },
      { timeout: 10000 }
    );
  }

  function cancelLookup() {
    lookup += 1;
    locating = false;
  }

  function pickTown() {
    cancelLookup();
    const picked = townList.find((t) => t.label === town);
    origin = picked ?? null;
    originLabel = picked?.label ?? "";
    state = "";
    problem = "";
  }

  const title = "Places near you — Adventure Spark";
  const description = "Find hikes, campsites and backpacking routes nearest to you.";
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:type" content="website" />
</svelte:head>

<div class="min-h-screen bg-stone-100">
  <div class="max-w-3xl mx-auto px-4 sm:px-6 py-8">
    <h1 class="text-2xl font-black text-stone-900">Places near you</h1>
    <p class="mt-1 text-sm text-stone-600">
      Your location stays in your browser; we don't send or store it. The map pictures come from a
      map service, which can tell what area you're looking at.
    </p>

    <div class="mt-5 bg-white rounded-2xl border border-stone-200 p-4 space-y-3">
      <button
        type="button"
        on:click={useMyLocation}
        disabled={locating}
        class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
      >
        <LocateFixed size={18} aria-hidden="true" />
        {locating ? "Finding you…" : "Use my location"}
      </button>

      <div class="grid gap-3 sm:grid-cols-3">
        <label class="text-sm font-medium text-stone-700">
          Or start from a town
          <select
            bind:value={town}
            on:change={pickTown}
            class="mt-1 w-full rounded-lg border-stone-300"
          >
            <option value="">Choose a town</option>
            {#each townList as t (t.label)}
              <option value={t.label}>{t.label}</option>
            {/each}
          </select>
        </label>
        <label class="text-sm font-medium text-stone-700">
          State
          <select
            bind:value={state}
            on:change={cancelLookup}
            class="mt-1 w-full rounded-lg border-stone-300"
          >
            <option value="">All states</option>
            {#each states as s (s)}
              <option value={s}>{s}</option>
            {/each}
          </select>
        </label>
        <label class="text-sm font-medium text-stone-700">
          Type
          <select bind:value={kind} class="mt-1 w-full rounded-lg border-stone-300">
            <option value="">Everything</option>
            <option value="hike">Hikes</option>
            <option value="camping">Campsites</option>
            <option value="backpacking">Backpacking</option>
          </select>
        </label>
      </div>
      {#if problem}
        <p class="text-sm text-red-700" role="alert">{problem}</p>
      {/if}
    </div>

    <p class="mt-5 text-sm text-stone-600" aria-live="polite">
      {results.length}
      {results.length === 1 ? "place" : "places"}{origin
        ? `, nearest to ${originLabel} first (straight-line distance)`
        : ""}
    </p>
    {#if results.length === 0}
      <p class="mt-2 text-sm text-stone-500">Nothing matches. Try another state or type.</p>
    {/if}
    {#if markers.length > 0}
      <div class="mt-2">
        <ListingMap {markers} {origin} height="360px" />
      </div>
      <p class="mt-1 text-xs text-stone-500">
        Green: hikes. Purple: campsites. Orange: backpacking.
      </p>
    {/if}
    <ul class="mt-3 space-y-2">
      {#each results as p (`${p.kind}/${p.slug}`)}
        <li>
          <a
            href="/{KINDS[p.kind].path}/{p.slug}"
            class="flex items-center justify-between gap-3 bg-white rounded-xl border border-stone-200 px-4 py-3 hover:border-emerald-400"
          >
            <span>
              <span class="block font-semibold text-stone-900">{p.name}</span>
              <span class="block text-sm text-stone-500">
                {KINDS[p.kind].label}{p.city ? ` · ${p.city}` : ""}{p.state ? `, ${p.state}` : ""}
              </span>
            </span>
            {#if p.miles !== null}
              <span class="text-sm font-semibold text-emerald-700 whitespace-nowrap">
                {p.miles < 10 ? p.miles.toFixed(1) : Math.round(p.miles)} mi
              </span>
            {/if}
          </a>
        </li>
      {/each}
    </ul>
  </div>
</div>
