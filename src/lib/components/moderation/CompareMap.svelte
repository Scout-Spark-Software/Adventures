<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import type L from "leaflet";
  import { DEFAULT_TILE_LAYER } from "$lib/utils/map-tiles";
  import type { Pin } from "$lib/moderation-preview";

  export let current: Pin | null;
  export let proposed: Pin | null;

  let container: HTMLDivElement;
  let map: L.Map | null = null;
  let destroyed = false;

  onMount(async () => {
    const leaflet = (await import("leaflet")).default;
    if (destroyed) return;
    map = leaflet.map(container);
    leaflet
      .tileLayer(DEFAULT_TILE_LAYER.url, {
        attribution: DEFAULT_TILE_LAYER.attribution,
        maxZoom: DEFAULT_TILE_LAYER.maxZoom,
      })
      .addTo(map);

    const points: [number, number][] = [];
    for (const [pin, color, label] of [
      [current, "#78716c", "Now"],
      [proposed, "#059669", "Proposed"],
    ] as const) {
      if (!pin) continue;
      points.push([pin.latitude, pin.longitude]);
      leaflet
        .circleMarker([pin.latitude, pin.longitude], {
          radius: 9,
          color: "#fff",
          weight: 2,
          fillColor: color,
          fillOpacity: 1,
        })
        .bindTooltip(label, { permanent: true, direction: "top" })
        .addTo(map);
    }
    map.fitBounds(points, { padding: [50, 50], maxZoom: 14 });
  });

  onDestroy(() => {
    destroyed = true;
    map?.remove();
  });
</script>

<svelte:head>
  <link
    rel="stylesheet"
    href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
    integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY="
    crossorigin=""
  />
</svelte:head>

<div class="isolate h-64 w-full overflow-hidden rounded-lg" bind:this={container}></div>
