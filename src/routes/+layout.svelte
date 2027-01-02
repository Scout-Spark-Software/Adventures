<script lang="ts">
  import "../app.css";
  import type { LayoutData } from "./$types";
  import Header from "$lib/components/Header.svelte";
  import Footer from "$lib/components/Footer.svelte";
  import { dev } from "$app/environment";
  import { page } from "$app/stores";

  export let data: LayoutData;
  $: user = data.user;
  const BASE_URL = "https://www.adventurespark.org";
  $: origin = data.isPreview ? $page.url.origin : BASE_URL;
  $: canonicalUrl = origin + $page.url.pathname;
  // A listing or post with its own photo sets og:image itself; everything else gets the default.
  $: pageData = $page.data;
  $: hasOwnImage = Boolean(
    pageData.hike?.bannerImageUrl ||
    pageData.campingSite?.bannerImageUrl ||
    pageData.backpacking?.bannerImageUrl ||
    pageData.post?.coverImageUrl
  );
</script>

<svelte:head>
  <link rel="canonical" href={canonicalUrl} />
  <meta property="og:site_name" content="Adventure Spark" />
  <meta property="og:url" content={canonicalUrl} />
  <meta name="twitter:card" content="summary_large_image" />
  {#if !hasOwnImage}
    <meta property="og:image" content="{origin}/og-default.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:image" content="{origin}/og-default.png" />
  {/if}
</svelte:head>

{#if data.isPreview}
  <div class="bg-yellow-400 text-yellow-900 text-center text-xs font-semibold py-1.5 px-4">
    Preview Environment
  </div>
{/if}

<Header {user} />

<main>
  <slot />
</main>

<Footer {user} />
