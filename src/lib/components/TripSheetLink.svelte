<script lang="ts">
  import { ClipboardList } from "lucide-svelte";

  export let href: string;
</script>

<a
  {href}
  class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-stone-300 text-stone-700 bg-white hover:bg-stone-50 transition-colors"
>
  <ClipboardList size={16} />
  Trip sheet
</a>
