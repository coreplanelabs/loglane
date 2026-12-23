<script setup lang="ts">
// Highlights a snippet on the client with Shiki's JavaScript engine and only the grammars the snippets use.
import type { HighlighterCore } from "shiki/core";

const props = withDefaults(defineProps<{ code: string; language?: string; theme?: "min-light" | "min-dark" }>(), { language: "bash", theme: "min-light" });

const LANGUAGES = ["bash", "yaml", "json", "markdown"] as const;
const html = ref("");
let highlighter: Promise<HighlighterCore> | null = null;

function load(): Promise<HighlighterCore> {
  highlighter ??= Promise.all([import("shiki/core"), import("shiki/engine/javascript")]).then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }]) =>
    createHighlighterCore({
      themes: [import("shiki/themes/min-light.mjs"), import("shiki/themes/min-dark.mjs")],
      langs: [import("shiki/langs/bash.mjs"), import("shiki/langs/yaml.mjs"), import("shiki/langs/json.mjs"), import("shiki/langs/markdown.mjs")],
      engine: createJavaScriptRegexEngine(),
    }),
  );
  return highlighter;
}

async function render() {
  if (!import.meta.client) return;
  const lang = (LANGUAGES as readonly string[]).includes(props.language) ? props.language : "bash";
  const shiki = await load().catch(() => null);
  html.value = shiki ? shiki.codeToHtml(props.code, { lang, theme: props.theme }) : "";
}

watch(() => [props.code, props.language, props.theme], render, { immediate: true });
</script>

<template>
  <!-- The markup is Shiki's rendering of our own snippets. -->
  <div v-if="html" class="shiki-container [&_pre]:bg-transparent! [&_pre]:font-mono [&_pre]:whitespace-pre" v-html="html" />
  <pre v-else class="font-mono whitespace-pre text-(--ui-text)">{{ code }}</pre>
</template>
