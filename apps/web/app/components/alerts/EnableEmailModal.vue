<script setup lang="ts">
import CodeSnippet from "~/components/CodeSnippet.vue";
import { Button } from "~/components/ui/button";

// How to enable email destinations: the steps, with the config for each, and a prompt that has an agent
// make the change in the deployment's repository.
const open = defineModel<boolean>("open", { default: false });

const BINDING = `"send_email": [{ "name": "EMAIL" }]`;
const FROM = `"vars": {\n  "ALERTS_EMAIL_FROM": "alerts@example.com"\n}`;
const DEPLOY = "bunx wrangler deploy -c apps/api/wrangler.jsonc";
const PROMPT = `Enable email alert destinations for this Loglane deployment.

1. In apps/api/wrangler.jsonc, add a send_email binding named EMAIL: "send_email": [{ "name": "EMAIL" }]. Keep the rest of the file as it is.
2. Ask me which address alerts should come from. Its domain must be onboarded to Cloudflare Email Service. If it is not alerts@ followed by the LOGLANE_DOMAIN var, set ALERTS_EMAIL_FROM to it under "vars".
3. Deploy the api worker with wrangler, then tell me to check that the domain is verified in Cloudflare Email Service.`;
</script>

<template>
  <UModal v-model:open="open" title="Enable email destinations" description="Loglane sends email through Cloudflare Email Service." :ui="{ content: 'sm:max-w-2xl' }">
    <template #body>
      <div class="flex flex-col gap-5">
        <ol class="flex flex-col gap-4">
          <li class="flex gap-3">
            <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--ui-bg-elevated) font-mono text-[11px] text-(--ui-text-muted)">1</span>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-(--ui-text-highlighted)">Onboard a sender domain</p>
              <p class="mt-0.5 text-sm text-(--ui-text-muted)">In the Cloudflare dashboard, add the domain you send from to Email Service and verify it.</p>
            </div>
          </li>
          <li class="flex gap-3">
            <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--ui-bg-elevated) font-mono text-[11px] text-(--ui-text-muted)">2</span>
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <div>
                <p class="text-sm font-medium text-(--ui-text-highlighted)">Bind it to the api worker</p>
                <p class="mt-0.5 text-sm text-(--ui-text-muted)">Add a <code class="font-mono text-xs text-(--ui-text)">send_email</code> binding named <code class="font-mono text-xs text-(--ui-text)">EMAIL</code>.</p>
              </div>
              <CodeSnippet label="apps/api/wrangler.jsonc" :code="BINDING" />
            </div>
          </li>
          <li class="flex gap-3">
            <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--ui-bg-elevated) font-mono text-[11px] text-(--ui-text-muted)">3</span>
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <div>
                <p class="text-sm font-medium text-(--ui-text-highlighted)">Pick the sender address <span class="font-normal text-(--ui-text-dimmed)">(optional)</span></p>
                <p class="mt-0.5 text-sm text-(--ui-text-muted)">Alerts come from <code class="font-mono text-xs text-(--ui-text)">alerts@</code> your Loglane domain unless you set one.</p>
              </div>
              <CodeSnippet label="apps/api/wrangler.jsonc" :code="FROM" />
            </div>
          </li>
          <li class="flex gap-3">
            <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--ui-bg-elevated) font-mono text-[11px] text-(--ui-text-muted)">4</span>
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <p class="text-sm font-medium text-(--ui-text-highlighted)">Redeploy the api worker</p>
              <CodeSnippet label="Terminal" :code="DEPLOY" />
            </div>
          </li>
        </ol>
        <div class="flex flex-col gap-2 border-t border-(--ui-border) pt-4">
          <div>
            <p class="text-sm font-medium text-(--ui-text-highlighted)">Or have your agent do it</p>
            <p class="mt-0.5 text-sm text-(--ui-text-muted)">Paste this into your coding agent in the Loglane repository.</p>
          </div>
          <CodeSnippet :code="PROMPT" wrap :lines="4" />
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <Button variant="secondary" @click="open = false">Done</Button>
      </div>
    </template>
  </UModal>
</template>
