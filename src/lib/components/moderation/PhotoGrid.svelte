<script lang="ts">
  import { ChevronLeft, ChevronRight, FileText, X } from "lucide-svelte";

  export let files: {
    id: string;
    fileUrl: string;
    fileName: string;
    fileType: string;
    isBanner: boolean;
  }[];

  $: images = files.filter((file) => file.fileType === "image");
  $: documents = files.filter((file) => file.fileType !== "image");

  let open: number | null = null;

  function step(by: number) {
    if (open !== null) open = (open + by + images.length) % images.length;
  }

  function onKey(event: KeyboardEvent) {
    if (open === null) return;
    if (event.key === "Escape") open = null;
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === "ArrowRight") step(1);
  }
</script>

<svelte:window on:keydown={onKey} />

<h3 class="mb-2 text-xs font-semibold uppercase tracking-widest text-stone-400">
  Photos ({images.length})
</h3>
{#if images.length === 0}
  <p class="text-sm text-amber-300">No photos were added.</p>
{:else}
  <div class="grid auto-rows-[7rem] grid-cols-2 gap-2 sm:auto-rows-[8.5rem] sm:grid-cols-3">
    {#each images as image, i (image.id)}
      <button
        type="button"
        class="relative overflow-hidden rounded-lg border border-white/10 {i === 0
          ? 'col-span-2 row-span-2'
          : ''}"
        aria-label="Enlarge {image.fileName}"
        on:click={() => (open = i)}
      >
        <img src={image.fileUrl} alt={image.fileName} class="h-full w-full object-cover" />
        {#if image.isBanner}
          <span
            class="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-xs text-white"
          >
            Cover photo
          </span>
        {/if}
      </button>
    {/each}
  </div>
{/if}
{#each documents as file (file.id)}
  <a
    href={file.fileUrl}
    target="_blank"
    rel="noopener noreferrer"
    class="mt-2 flex items-center gap-2 text-sm text-emerald-300 hover:underline"
  >
    <FileText size={14} />
    {file.fileName}
  </a>
{/each}

{#if open !== null && images[open]}
  <div
    class="fixed inset-0 z-[2000] flex items-center justify-center bg-black/90 p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Photo"
  >
    <img
      src={images[open].fileUrl}
      alt={images[open].fileName}
      class="max-h-full max-w-full object-contain"
    />
    <button
      type="button"
      class="absolute right-4 top-4 text-white"
      aria-label="Close photo"
      on:click={() => (open = null)}
    >
      <X size={28} />
    </button>
    {#if images.length > 1}
      <button
        type="button"
        class="absolute left-4 text-white"
        aria-label="Previous photo"
        on:click={() => step(-1)}
      >
        <ChevronLeft size={36} />
      </button>
      <button
        type="button"
        class="absolute right-4 text-white"
        aria-label="Next photo"
        on:click={() => step(1)}
      >
        <ChevronRight size={36} />
      </button>
    {/if}
  </div>
{/if}
