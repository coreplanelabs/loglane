<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { useWorkspacesApi } from "~/composables/useApi";
import { useSession } from "~/composables/useSession";
import { useWorkspace, useWorkspaces } from "~/composables/useWorkspace";
import { getApiError } from "~/utils/api-types";
import { AlertCircleIcon, CopyIcon, UploadIcon } from "~/utils/icons";
import { slugProblem } from "~/utils/workspaces";

// The workspace's settings: one row per setting, its label and a line about it on
// the left and the control on the right, in three groups: the workspace's details, its company domain
// (admins), and deleting it (the owner).
definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Workspace · Loglane" });

const api = useWorkspacesApi();
const toast = useToast();
const { copy } = useClipboard();
const { session } = useSession();
const { current, can, isOwner, replace, forget } = useWorkspace();
const { workspaces, load: loadWorkspaces, remove: removeFromList, upsert } = useWorkspaces();
const route = useRoute();

const canEdit = computed(() => can("workspaces:write"));
const host = ref("");
onMounted(() => (host.value = window.location.host));

// ---------- details ----------

const name = ref("");
const slug = ref("");
const description = ref("");
function reset() {
  name.value = current.value?.name ?? "";
  slug.value = current.value?.slug ?? "";
  description.value = current.value?.description ?? "";
}
watch(current, reset, { immediate: true });

const slugIssue = computed(() => (slug.value && slug.value !== current.value?.slug ? slugProblem(slug.value) : null));
const nameIssue = computed(() => (name.value.trim().length < 4 ? "At least 4 characters." : null));
const changed = computed(
  () => !!current.value && (name.value.trim() !== current.value.name || slug.value !== current.value.slug || (description.value.trim() || null) !== current.value.description),
);
const saving = ref(false);
const saveError = ref<string | null>(null);

function applied(updated: Parameters<typeof replace>[0]) {
  replace(updated);
  upsert(updated);
}

async function save() {
  const workspace = current.value;
  if (!workspace || !changed.value || slugIssue.value || nameIssue.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const updated = await api.update(workspace.id, { name: name.value.trim(), slug: slug.value, description: description.value.trim() || null });
    applied(updated);
    toast.add({ title: "Workspace updated" });
    // A new slug moves every URL of the workspace: this page follows it.
    if (updated.slug !== workspace.slug) await navigateTo({ path: `/${updated.slug}/settings`, query: route.query }, { replace: true });
  } catch (err) {
    const failure = getApiError("Loglane could not save the workspace.", err);
    saveError.value = failure.status === 409 ? "This slug is taken. Choose another." : failure.message;
  } finally {
    saving.value = false;
  }
}

async function copyId() {
  if (!current.value) return;
  await copy(current.value.id);
  toast.add({ title: "Workspace ID copied" });
}

// ---------- icon ----------

const fileInput = ref<HTMLInputElement | null>(null);
const iconBusy = ref(false);

async function onIconChosen(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  const workspace = current.value;
  if (!file || !workspace) return;
  if (file.size > 1024 * 1024) {
    toast.add({ title: "The image is larger than 1 MB.", color: "error" });
    return;
  }
  iconBusy.value = true;
  try {
    applied(await api.setIcon(workspace.id, file));
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not upload the icon.", err).message, color: "error" });
  } finally {
    iconBusy.value = false;
  }
}

async function removeIcon() {
  const workspace = current.value;
  if (!workspace) return;
  iconBusy.value = true;
  try {
    applied(await api.removeIcon(workspace.id));
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not remove the icon.", err).message, color: "error" });
  } finally {
    iconBusy.value = false;
  }
}

// ---------- company domain ----------

// The API accepts only the domain of the admin's own address, so that is the one on offer.
const ownDomain = computed(() => session.value?.user?.email.split("@")[1]?.toLowerCase() ?? null);
const savingDomain = ref(false);

async function patchDomain(body: { domain?: string | null; autoJoinEnabled?: boolean }) {
  const workspace = current.value;
  if (!workspace) return;
  savingDomain.value = true;
  try {
    applied(await api.update(workspace.id, body));
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not change the company domain.", err).message, color: "error" });
  } finally {
    savingDomain.value = false;
  }
}

// ---------- delete ----------

const deleteOpen = ref(false);
const typedName = ref("");
const deleting = ref(false);
watch(deleteOpen, (open) => {
  if (open) typedName.value = "";
});

async function deleteWorkspace() {
  const workspace = current.value;
  if (!workspace || typedName.value !== workspace.name) return;
  deleting.value = true;
  try {
    await api.remove(workspace.id);
    removeFromList(workspace.id);
    deleteOpen.value = false;
    toast.add({ title: `Deleted ${workspace.name}` });
    const next = (workspaces.value ?? (await loadWorkspaces(true).catch(() => []))).find((w) => w.id !== workspace.id);
    if (!next) forget();
    await navigateTo(next ? `/${next.slug}` : "/new", { replace: true });
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not delete the workspace.", err).message, color: "error" });
  } finally {
    deleting.value = false;
  }
}

const row = "flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8";
const label = "flex min-w-0 flex-col gap-0.5 sm:w-1/2";
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Workspace">
      <!-- Only once something changed: an idle Save would read as something to do. -->
      <template v-if="canEdit && changed" #actions>
        <Button variant="ghost" size="sm" @click="reset">Discard</Button>
        <Button size="sm" :loading="saving" :disabled="!!slugIssue || !!nameIssue" @click="save">Save changes</Button>
      </template>
    </PageHeader>

    <div v-if="current" class="mx-auto flex w-full max-w-3xl flex-col gap-8 px-3 py-6 sm:px-6">
      <section class="flex flex-col gap-3">
        <h2 class="text-base font-semibold text-(--ui-text-highlighted)">General</h2>
        <form class="divide-y divide-(--ui-border) rounded-lg border border-(--ui-border) bg-(--ui-bg-elevated)/40" @submit.prevent="save">
          <div :class="row">
            <div :class="label">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Icon</span>
              <span class="text-sm text-(--ui-text-muted)">PNG, JPEG, WebP or ICO, up to 1 MB.</span>
            </div>
            <div class="flex items-center gap-3">
              <WorkspaceAvatar :workspace="current" size="xl" />
              <template v-if="canEdit">
                <Button type="button" variant="secondary" size="sm" :loading="iconBusy" @click="fileInput?.click()"><Icon :icon="UploadIcon" />Upload</Button>
                <Button v-if="current.iconUpdatedAt" type="button" variant="ghost" size="sm" :disabled="iconBusy" @click="removeIcon">Remove</Button>
                <input ref="fileInput" type="file" class="hidden" accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon" @change="onIconChosen" />
              </template>
            </div>
          </div>

          <div :class="row">
            <label :class="label" for="workspace-name">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Name</span>
              <span class="text-sm text-(--ui-text-muted)">Shown in the app and in emails.</span>
            </label>
            <div class="flex flex-col gap-1 sm:w-1/2">
              <Input id="workspace-name" v-model="name" maxlength="128" :disabled="!canEdit" />
              <span v-if="canEdit && nameIssue && name !== current.name" class="text-xs text-(--ui-error)">{{ nameIssue }}</span>
            </div>
          </div>

          <div :class="row">
            <label :class="label" for="workspace-slug">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Slug</span>
              <span class="text-sm text-(--ui-text-muted)">The start of every link to the workspace.</span>
            </label>
            <div class="flex flex-col gap-1 sm:w-1/2">
              <div
                class="flex h-8 items-center overflow-hidden rounded-md border border-(--ui-border) bg-(--ui-bg) focus-within:ring-1 focus-within:ring-(--ui-border-accented)"
                :class="!canEdit && 'opacity-60'"
              >
                <span class="shrink-0 border-r border-(--ui-border) bg-(--ui-bg-muted) px-2.5 py-1.5 font-mono text-[13px] text-(--ui-text-dimmed)">{{ host || "loglane" }}/</span>
                <input
                  id="workspace-slug"
                  v-model="slug"
                  maxlength="64"
                  spellcheck="false"
                  autocomplete="off"
                  :disabled="!canEdit"
                  class="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[13px] text-(--ui-text-highlighted) outline-none"
                />
              </div>
              <span v-if="slugIssue" class="text-xs text-(--ui-error)">{{ slugIssue }}</span>
            </div>
          </div>

          <div :class="row">
            <div :class="label">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Workspace ID</span>
              <span class="text-sm text-(--ui-text-muted)">For the API and the CLI.</span>
            </div>
            <div class="flex h-8 items-center gap-1 rounded-md border border-(--ui-border) bg-(--ui-bg-muted) py-1 pr-1 pl-2.5 sm:w-1/2">
              <code class="min-w-0 flex-1 truncate font-mono text-[13px] text-(--ui-text-muted)">{{ current.id }}</code>
              <UTooltip text="Copy">
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Copy the workspace ID" @click="copyId"><Icon :icon="CopyIcon" /></Button>
              </UTooltip>
            </div>
          </div>

          <div :class="row" class="sm:items-start">
            <label :class="label" for="workspace-description">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Description</span>
              <span class="text-sm text-(--ui-text-muted)">What the workspace is for.</span>
            </label>
            <UTextarea id="workspace-description" v-model="description" :rows="3" :maxlength="1000" :disabled="!canEdit" placeholder="Optional" class="sm:w-1/2" />
          </div>
          <button type="submit" class="hidden" />
        </form>
        <p v-if="saveError" class="text-sm text-(--ui-error)" role="alert">{{ saveError }}</p>
      </section>

      <section v-if="canEdit" class="flex flex-col gap-3">
        <h2 class="text-base font-semibold text-(--ui-text-highlighted)">Company domain</h2>
        <div class="divide-y divide-(--ui-border) rounded-lg border border-(--ui-border) bg-(--ui-bg-elevated)/40">
          <div :class="row">
            <div :class="label">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Domain</span>
              <span class="text-sm text-(--ui-text-muted)">The domain of your own email address.</span>
            </div>
            <div class="flex items-center gap-2">
              <span v-if="current.domain" class="font-mono text-sm text-(--ui-text-highlighted)">{{ current.domain }}</span>
              <Button v-if="current.domain" variant="ghost" size="sm" :disabled="savingDomain" @click="patchDomain({ domain: null, autoJoinEnabled: false })">Remove</Button>
              <Button v-else-if="ownDomain" variant="secondary" size="sm" :loading="savingDomain" @click="patchDomain({ domain: ownDomain })">Use {{ ownDomain }}</Button>
            </div>
          </div>
          <div :class="row">
            <label :class="label" for="workspace-auto-join">
              <span class="text-sm font-medium" :class="current.domain ? 'text-(--ui-text-highlighted)' : 'text-(--ui-text-dimmed)'">Join automatically</span>
              <span class="text-sm text-(--ui-text-muted)">People who sign up with an address at {{ current.domain ?? "the domain" }} join as members.</span>
            </label>
            <USwitch
              id="workspace-auto-join"
              :model-value="current.autoJoinEnabled"
              :disabled="!current.domain || savingDomain"
              @update:model-value="(value: boolean) => patchDomain({ autoJoinEnabled: value })"
            />
          </div>
        </div>
      </section>

      <section v-if="isOwner" class="flex flex-col gap-3">
        <h2 class="text-base font-semibold text-(--ui-text-highlighted)">Danger zone</h2>
        <div class="rounded-lg border border-(--ui-error)/30">
          <div :class="row">
            <div :class="label">
              <span class="text-sm font-medium text-(--ui-text-highlighted)">Delete workspace</span>
              <span class="text-sm text-(--ui-text-muted)">Everything in it stops at once and is purged after 60 days.</span>
            </div>
            <Button variant="destructive" size="sm" @click="deleteOpen = true">Delete workspace…</Button>
          </div>
        </div>
      </section>
    </div>

    <UModal v-model:open="deleteOpen" :title="`Delete ${current?.name ?? 'workspace'}?`" :icon="AlertCircleIcon">
      <template #body>
        <form id="delete-workspace" class="flex flex-col gap-1.5" @submit.prevent="deleteWorkspace">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="delete-workspace-name">Type <span class="font-medium text-(--ui-text-highlighted)">{{ current?.name }}</span> to confirm</label>
          <Input id="delete-workspace-name" v-model="typedName" autocomplete="off" autofocus />
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="deleteOpen = false">Cancel</Button>
          <Button type="submit" form="delete-workspace" variant="destructive" :loading="deleting" :disabled="typedName !== current?.name">Delete</Button>
        </div>
      </template>
    </UModal>
  </div>
</template>
