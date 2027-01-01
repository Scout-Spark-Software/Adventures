<svelte:head>
  <title>Sign Up - Adventure Spark</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="min-h-[70vh] bg-stone-100 flex items-center justify-center px-4 py-16">
  <div class="w-full max-w-md bg-white rounded-2xl shadow-sm border border-stone-200 p-6">
    <h1 class="text-2xl font-black text-stone-900 mb-2">Create an account</h1>
    <p class="text-sm text-stone-500 mb-5">
      Accounts are for adults, such as leaders and parents. Scouts can browse every adventure
      without one.
    </p>

    <form method="GET" data-sveltekit-reload class="space-y-5">
      <label class="flex items-start gap-3 text-sm text-stone-700">
        <input
          type="checkbox"
          name="adult"
          value="yes"
          required
          class="mt-0.5 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
        />
        <span>I am 18 or older.</span>
      </label>
      <button
        type="submit"
        class="w-full px-6 py-3 rounded-full text-sm font-bold text-stone-950 bg-emerald-400 hover:bg-emerald-300 transition-colors"
      >
        Continue
      </button>
    </form>

    <p class="mt-5 text-sm text-stone-500">
      Already have an account? <a href="/login" class="font-semibold text-emerald-700">Sign in</a>
    </p>
  </div>
</div>
