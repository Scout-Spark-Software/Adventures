<script lang="ts">
  const title = "About — Adventure Spark";
  const description =
    "What Adventure Spark is, who it is for, and how its listings are checked before they appear.";
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:type" content="website" />
</svelte:head>

<div class="min-h-screen bg-stone-100">
  <div class="max-w-2xl mx-auto px-4 sm:px-6 py-10 space-y-6 text-stone-700 leading-relaxed">
    <h1 class="text-3xl font-black text-stone-900">About Adventure Spark</h1>
    <p>
      Adventure Spark helps Scouts, their leaders and their families find places to hike, camp and
      backpack. Anyone can browse it. Accounts are for adults, who can add places and suggest fixes.
    </p>

    <h2 class="text-xl font-bold text-stone-900">How listings are checked</h2>
    <ul class="list-disc pl-5 space-y-2">
      <li>A place a member submits is reviewed by a site moderator before it appears.</li>
      <li>So is a change a member suggests to a published place.</li>
      <li>Members can flag a photo, and a moderator reviews the flag.</li>
    </ul>
    <p>
      A review is not a site visit. Conditions, fees, closures and rules change, so confirm them
      with the land manager or campground before you go, and follow your unit's and council's
      requirements.
    </p>

    <h2 class="text-xl font-bold text-stone-900">Spotted something wrong?</h2>
    <p>
      <a href="/login" class="text-emerald-700 font-semibold underline">Sign in</a>, open the place
      and suggest an edit.
    </p>

    <p class="text-sm text-stone-500 border-t border-stone-300 pt-4">
      Adventure Spark is an independent community site. It is not affiliated with, endorsed by, or
      sponsored by Scouting America or any official scouting organization.
    </p>
  </div>
</div>
