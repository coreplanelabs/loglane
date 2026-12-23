<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import TokensList from "~/components/settings/TokensList.vue";
import ViewTokenModal from "~/components/settings/ViewTokenModal.vue";
import { TOKEN_KIND_LABELS, useCreateToken, useTokens } from "~/composables/tokens/useTokens";
import { useWorkspace } from "~/composables/useWorkspace";
import { getApiError, type TokenKind } from "~/utils/api-types";
import { PlusIcon } from "~/utils/icons";
import { SCOPE_GROUPS } from "~/utils/workspaces";

const props = defineProps<{ kind: TokenKind; title: string; description: string }>();

const { list } = useTokens(props.kind);
const { createToken, loading: creating } = useCreateToken(props.kind);
const toast = useToast();
const label = computed(() => TOKEN_KIND_LABELS[props.kind]);

// What the person may do with this kind of token here (their scopes in the workspace).
const { scopes: held, can } = useWorkspace();
const resource = computed(() => (props.kind === "api" ? "api_keys" : "telemetry_tokens"));
const canCreate = computed(() => can(`${resource.value}:write`));

const createOpen = ref(false);
const name = ref("");

// An API key holds all of its creator's scopes unless they pick some: grouped per resource, only the ones
// they hold themselves.
const limitScopes = ref(false);
const chosen = ref<string[]>([]);
const scopeGroups = computed(() =>
  SCOPE_GROUPS.map((group) => ({ ...group, scopes: group.scopes.filter((entry) => held.value.includes(entry.scope)) })).filter((group) => group.scopes.length),
);
function toggleScope(scope: string, on: boolean) {
  chosen.value = on ? [...new Set([...chosen.value, scope])] : chosen.value.filter((entry) => entry !== scope);
}
const created = ref<{ name: string; secret: string } | null>(null);
const createdOpen = computed({
  get: () => created.value !== null,
  set: (open: boolean) => {
    if (!open) created.value = null;
  },
});

function openCreate() {
  name.value = "";
  limitScopes.value = false;
  chosen.value = held.value.filter((scope) => scope.endsWith(":read"));
  createOpen.value = true;
}

async function submitCreate() {
  const value = name.value.trim();
  if (!value) return;
  try {
    const result = await createToken(value, props.kind === "api" && limitScopes.value ? chosen.value : undefined);
    createOpen.value = false;
    created.value = { name: result.token.name, secret: result.secret };
  } catch (err) {
    toast.add({ title: getApiError(`Loglane could not create the ${label.value.one}.`, err).message, color: "error" });
  }
}

onMounted(list);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader :title="title" :description="description" :bordered="!!$slots.before">
      <template v-if="canCreate" #actions>
        <Button size="sm" @click="openCreate"><Icon :icon="PlusIcon" />Create {{ kind === "api" ? "an API key" : "an ingest token" }}</Button>
      </template>
    </PageHeader>
    <!-- A section above the list (how to use a key, the MCP endpoint): full width, on the gutter, over a hairline. -->
    <section v-if="$slots.before" class="flex flex-col gap-3 border-b border-(--ui-border) px-3 py-4 sm:px-6">
      <slot name="before" />
    </section>
    <TokensList :kind="kind" :can-create="canCreate" @create="openCreate" />
    <slot name="after" />

    <UModal v-model:open="createOpen" :title="`Create ${kind === 'api' ? 'an API key' : 'an ingest token'}`" :description="kind === 'api' ? 'An API key acts as you in this workspace, for the API, the CLI and the MCP endpoint. It cannot manage API keys.' : 'An ingest token lets a service send telemetry to this workspace.'" :ui="kind === 'api' ? { content: 'sm:max-w-xl' } : undefined">
      <template #body>
        <form id="create-token" class="flex flex-col gap-5" @submit.prevent="submitCreate">
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="token-name">Name</label>
            <Input id="token-name" v-model="name" maxlength="128" autofocus :placeholder="kind === 'api' ? 'claude-code' : 'checkout-api production'" />
          </div>
          <div v-if="kind === 'api'" class="flex flex-col gap-1.5">
            <span class="text-xs font-medium text-(--ui-text-muted)">Access</span>
            <div class="inline-flex w-fit rounded-md p-0.5 shadow-hairline" role="radiogroup" aria-label="Access">
              <button
                v-for="option in [
                  { value: false, label: 'Everything you can do' },
                  { value: true, label: 'Only some scopes' },
                ]"
                :key="String(option.value)"
                type="button"
                role="radio"
                :aria-checked="limitScopes === option.value"
                class="inline-flex h-7 items-center rounded px-3 text-sm transition-colors"
                :class="limitScopes === option.value ? 'bg-(--ui-bg-elevated) text-(--ui-text-highlighted)' : 'text-(--ui-text-muted) hover:text-(--ui-text)'"
                @click="limitScopes = option.value"
              >
                {{ option.label }}
              </button>
            </div>
            <ul v-if="limitScopes" class="mt-2 divide-y divide-(--ui-border) rounded-lg shadow-hairline">
              <li v-for="group in scopeGroups" :key="group.resource" class="flex items-center justify-between gap-3 px-3 py-2">
                <span class="text-sm text-(--ui-text-highlighted)">{{ group.label }}</span>
                <span class="flex items-center gap-4">
                  <UCheckbox
                    v-for="entry in group.scopes"
                    :key="entry.scope"
                    :model-value="chosen.includes(entry.scope)"
                    :label="entry.label"
                    size="sm"
                    @update:model-value="(on: boolean | 'indeterminate') => toggleScope(entry.scope, on === true)"
                  />
                </span>
              </li>
            </ul>
          </div>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="createOpen = false">Cancel</Button>
          <Button type="submit" form="create-token" :loading="creating" :disabled="!name.trim() || (kind === 'api' && limitScopes && !chosen.length)">Create</Button>
        </div>
      </template>
    </UModal>

    <ViewTokenModal v-if="created" v-model:open="createdOpen" :kind="kind" :name="created.name" :secret="created.secret">
      <slot name="created" :secret="created.secret" />
    </ViewTokenModal>
  </div>
</template>
