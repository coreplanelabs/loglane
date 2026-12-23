<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import PersonName from "~/components/PersonName.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { useWorkspacesApi } from "~/composables/useApi";
import { useSession } from "~/composables/useSession";
import { useMembers, useWorkspace, useWorkspaces } from "~/composables/useWorkspace";
import { getApiError } from "~/utils/api-types";
import { CopyIcon, DoorOpenIcon, MailIcon, ShieldCheckIcon, TrashIcon, UserIcon, UserPlusIcon } from "~/utils/icons";
import { ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON } from "~/utils/table-rows";
import { type Invite, type Member, POSITION_LABELS } from "~/utils/workspaces";

// Who is in the workspace and what they are, and the invites still waiting. What each person can do here
// follows their scopes: the owner and admins manage members and invites; anyone but the owner can leave.
definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Members · Loglane" });

const api = useWorkspacesApi();
const toast = useToast();
const { copy } = useClipboard();
const { session } = useSession();
const { current, can, isOwner } = useWorkspace();
const { remove: removeFromList } = useWorkspaces();
const { members, load, set } = useMembers();

const me = computed(() => session.value?.user?.id ?? null);
const canInvite = computed(() => can("workspace_members:write"));
const canRemove = computed(() => can("workspace_members:delete"));
const canSeeInvites = computed(() => can("workspace_members:read"));

const failed = ref<string | null>(null);
async function loadMembers() {
  try {
    await load(true);
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the members.", error).message;
  }
}

// ---------- invites ----------

const invites = ref<Invite[] | null>(null);
// The link of each invite made on this page: the API hands it out only when the invite is made.
const inviteUrls = useState<Record<string, string>>("invite-urls", () => ({}));
async function loadInvites() {
  if (!current.value || !canSeeInvites.value) return;
  try {
    invites.value = (await api.invites.list(current.value.id)).filter((invite) => invite.status === "pending");
  } catch {
    invites.value = [];
  }
}
onMounted(() => void Promise.all([loadMembers(), loadInvites()]));

const inviteOpen = ref(false);
const inviteEmail = ref("");
const invitePosition = ref<"member" | "admin">("member");
const inviting = ref(false);
const inviteError = ref<string | null>(null);
function openInvite() {
  inviteEmail.value = "";
  invitePosition.value = "member";
  inviteError.value = null;
  inviteOpen.value = true;
}

async function copyLink(url: string) {
  await copy(url);
  toast.add({ title: "Copied the invite link" });
}

async function sendInvite(email: string, position: "member" | "admin") {
  if (!current.value) return null;
  const created = await api.invites.create(current.value.id, { email, position });
  inviteUrls.value = { ...inviteUrls.value, [created.invite.id]: created.url };
  invites.value = [created.invite, ...(invites.value ?? []).filter((invite) => invite.email !== created.invite.email)];
  return created;
}

async function submitInvite() {
  const email = inviteEmail.value.trim();
  if (!email) return;
  inviting.value = true;
  inviteError.value = null;
  try {
    const created = await sendInvite(email, invitePosition.value);
    if (!created) return;
    inviteOpen.value = false;
    toast.add({
      title: created.emailed ? `Invited ${created.invite.email}` : `Invite ready for ${created.invite.email}`,
      description: created.emailed ? undefined : "Email is not set up on this deployment: send them the link.",
      actions: [{ label: "Copy link", icon: CopyIcon, onClick: () => void copyLink(created.url) }],
    });
  } catch (error) {
    inviteError.value = getApiError("Loglane could not send the invite.", error).message;
  } finally {
    inviting.value = false;
  }
}

// An invite made before this page load has no link to copy: sending it again makes a new one (the old link
// stops working) and copies that.
async function resend(invite: Invite) {
  try {
    const created = await sendInvite(invite.email, invite.position === "admin" ? "admin" : "member");
    if (created) await copyLink(created.url);
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not send the invite again.", error).message, color: "error" });
  }
}

const revoking = ref<Invite | null>(null);
const revokeOpen = ref(false);
const revokeBusy = ref(false);
async function revoke() {
  const invite = revoking.value;
  if (!invite || !current.value) return;
  revokeBusy.value = true;
  try {
    await api.invites.revoke(current.value.id, invite.id);
    invites.value = (invites.value ?? []).filter((entry) => entry.id !== invite.id);
    revokeOpen.value = false;
    toast.add({ title: `Revoked the invite for ${invite.email}` });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not revoke the invite.", error).message, color: "error" });
  } finally {
    revokeBusy.value = false;
  }
}

function inviteActions(invite: Invite): DropdownMenuItem[][] {
  const url = inviteUrls.value[invite.id];
  const groups: DropdownMenuItem[][] = [];
  if (url) groups.push([{ label: "Copy link", icon: CopyIcon, onSelect: () => void copyLink(url) }]);
  else if (canInvite.value) groups.push([{ label: "Send again and copy link", icon: MailIcon, onSelect: () => void resend(invite) }]);
  if (canRemove.value)
    groups.push([
      {
        label: "Revoke invite…",
        icon: TrashIcon,
        color: "error" as const,
        onSelect: () => {
          revoking.value = invite;
          revokeOpen.value = true;
        },
      },
    ]);
  return groups;
}

// ---------- members ----------

async function setPosition(member: Member, position: "admin" | "member") {
  if (!current.value) return;
  try {
    await api.members.setPosition(current.value.id, member.userId, position);
    set((members.value ?? []).map((entry) => (entry.userId === member.userId ? { ...entry, position } : entry)));
    toast.add({ title: `${member.name || member.email} is now ${position === "admin" ? "an admin" : "a member"}` });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not change the position.", error).message, color: "error" });
  }
}

const removing = ref<Member | null>(null);
const removeOpen = ref(false);
const removeBusy = ref(false);
const leaving = computed(() => !!removing.value && removing.value.userId === me.value);
async function removeMember() {
  const member = removing.value;
  const workspace = current.value;
  if (!member || !workspace) return;
  removeBusy.value = true;
  try {
    await api.members.remove(workspace.id, member.userId);
    removeOpen.value = false;
    if (member.userId === me.value) {
      removeFromList(workspace.id);
      toast.add({ title: `You left ${workspace.name}` });
      await navigateTo("/", { replace: true });
      return;
    }
    set((members.value ?? []).filter((entry) => entry.userId !== member.userId));
    toast.add({ title: `Removed ${member.name || member.email}` });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not remove them.", error).message, color: "error" });
  } finally {
    removeBusy.value = false;
  }
}

// The owner's place never changes and they cannot leave. Only the owner makes admins or removes one.
function memberActions(member: Member): DropdownMenuItem[][] {
  if (member.position === "owner") return [];
  const groups: DropdownMenuItem[][] = [];
  if (member.userId !== me.value && canInvite.value) {
    if (member.position === "member" && isOwner.value) groups.push([{ label: "Make admin", icon: ShieldCheckIcon, onSelect: () => void setPosition(member, "admin") }]);
    if (member.position === "admin" && isOwner.value) groups.push([{ label: "Make member", icon: UserIcon, onSelect: () => void setPosition(member, "member") }]);
  }
  const ask = () => {
    removing.value = member;
    removeOpen.value = true;
  };
  if (member.userId === me.value) groups.push([{ label: "Leave workspace…", icon: DoorOpenIcon, color: "error" as const, onSelect: ask }]);
  else if (canRemove.value && (member.position !== "admin" || isOwner.value))
    groups.push([{ label: "Remove from workspace…", icon: TrashIcon, color: "error" as const, onSelect: ask }]);
  return groups;
}

const POSITION_ORDER = { owner: 0, admin: 1, member: 2 } as const;
const memberQuery = ref("");
const inviteQuery = ref("");
const matches = (query: string, ...values: (string | null | undefined)[]) => {
  const needle = query.trim().toLowerCase();
  return !needle || values.some((value) => value?.toLowerCase().includes(needle));
};
const shownMembers = computed(() =>
  [...(members.value ?? [])]
    .filter((member) => matches(memberQuery.value, member.name, member.email))
    .sort((a, b) => POSITION_ORDER[a.position] - POSITION_ORDER[b.position] || (a.name || a.email).localeCompare(b.name || b.email)),
);
const shownInvites = computed(() => (invites.value ?? []).filter((invite) => matches(inviteQuery.value, invite.email)));

// Only the owner makes admins or turns one back into a member, and never for themselves or the owner.
const canChangePosition = (member: Member) => isOwner.value && canInvite.value && member.position !== "owner" && member.userId !== me.value;
// The menu keeps what the position select does not: leaving and removing.
const removeActions = (member: Member) => memberActions(member).filter((group) => group.some((item) => item.color === "error"));

const avatarUi = { root: "bg-(--ui-bg-accented) border border-(--ui-border)", fallback: "text-(--ui-text) uppercase" };
const POSITIONS = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
] as const;
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Members" />

    <div class="mx-auto flex w-full max-w-3xl flex-col gap-8 px-3 py-6 sm:px-6">
      <section class="flex flex-col gap-3">
        <div class="flex flex-col gap-0.5">
          <h2 class="text-base font-semibold text-(--ui-text-highlighted)">Members</h2>
          <p class="text-sm text-(--ui-text-muted)">Who is in {{ current?.name ?? "the workspace" }}, and what each person can do.</p>
        </div>
        <div class="overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg-elevated)/40">
          <div class="border-b border-(--ui-border) p-2">
            <UInput v-model="memberQuery" icon="i-lucide-search" placeholder="Search members" variant="none" class="w-full" />
          </div>
          <p v-if="failed" class="px-4 py-6 text-sm text-(--ui-error)">{{ failed }}</p>
          <div v-else-if="!members" class="divide-y divide-(--ui-border)">
            <div v-for="n in 3" :key="n" class="flex items-center gap-3 px-4 py-3">
              <USkeleton class="size-8 shrink-0 rounded-full" />
              <div class="flex flex-1 flex-col gap-1.5">
                <USkeleton class="h-3.5 w-40" />
                <USkeleton class="h-3 w-56" />
              </div>
            </div>
          </div>
          <p v-else-if="!shownMembers.length" class="px-4 py-8 text-center text-sm text-(--ui-text-muted)">No members match.</p>
          <ul v-else class="divide-y divide-(--ui-border)">
            <li v-for="member in shownMembers" :key="member.userId" class="flex items-center justify-between gap-3 px-4 py-3">
              <div class="flex min-w-0 items-center gap-3">
                <UAvatar :src="member.avatarUrl ?? undefined" :alt="member.name || member.email" size="sm" :ui="avatarUi" class="shrink-0" />
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-(--ui-text-highlighted)">
                    {{ member.name || member.email }}<span v-if="member.userId === me" class="font-normal text-(--ui-text-dimmed)"> (you)</span>
                  </p>
                  <p class="mt-0.5 truncate text-xs text-(--ui-text-muted)">
                    {{ member.email }}<span class="text-(--ui-text-dimmed)"> · </span>
                    <template v-if="member.lastActiveAt">Active <Timestamp :date="member.lastActiveAt" format="relative" action="Last active" /></template>
                    <template v-else>Joined <Timestamp :date="member.createdAt" format="relative" action="Joined" /></template>
                  </p>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <USelect
                  v-if="canChangePosition(member)"
                  :model-value="member.position as 'admin' | 'member'"
                  :items="[...POSITIONS]"
                  size="xs"
                  variant="soft"
                  class="w-28"
                  :aria-label="`Position of ${member.name || member.email}`"
                  @update:model-value="(value: string) => value !== member.position && setPosition(member, value as 'admin' | 'member')"
                />
                <span v-else class="text-xs text-(--ui-text-muted)">{{ POSITION_LABELS[member.position] }}</span>
                <UDropdownMenu v-if="removeActions(member).length" :items="removeActions(member)" :content="{ align: 'end' }">
                  <Button v-bind="ROW_ACTIONS_BUTTON" :aria-label="`Actions for ${member.name || member.email}`"><Icon :icon="ROW_ACTIONS_ICON" /></Button>
                </UDropdownMenu>
                <span v-else class="size-7" />
              </div>
            </li>
          </ul>
        </div>
      </section>

      <section v-if="canSeeInvites" class="flex flex-col gap-3">
        <div class="flex items-end justify-between gap-4">
          <div class="flex flex-col gap-0.5">
            <h2 class="text-base font-semibold text-(--ui-text-highlighted)">Invites</h2>
            <p class="text-sm text-(--ui-text-muted)">Invite teammates by email. A link lasts 14 days.</p>
          </div>
          <Button v-if="canInvite" size="sm" class="shrink-0" @click="openInvite"><Icon :icon="UserPlusIcon" />Invite</Button>
        </div>
        <div class="overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg-elevated)/40">
          <div v-if="(invites?.length ?? 0) > 5" class="border-b border-(--ui-border) p-2">
            <UInput v-model="inviteQuery" icon="i-lucide-search" placeholder="Search invites" variant="none" class="w-full" />
          </div>
          <div v-if="!invites" class="px-4 py-3"><USkeleton class="h-9 w-full" /></div>
          <p v-else-if="!shownInvites.length" class="px-4 py-8 text-center text-sm text-(--ui-text-muted)">No pending invites.</p>
          <ul v-else class="divide-y divide-(--ui-border)">
            <li v-for="invite in shownInvites" :key="invite.id" class="flex items-center justify-between gap-3 px-4 py-3">
              <div class="min-w-0">
                <p class="truncate text-sm font-medium text-(--ui-text-highlighted)">{{ invite.email }}</p>
                <p class="mt-0.5 truncate text-xs text-(--ui-text-muted)">
                  Invited by <PersonName :user-id="invite.createdBy" /><span class="text-(--ui-text-dimmed)"> · </span>expires
                  <Timestamp :date="invite.expiresAt" format="relative" action="Expires" />
                </p>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <span class="text-xs text-(--ui-text-muted)">{{ POSITION_LABELS[invite.position] }}</span>
                <UDropdownMenu v-if="inviteActions(invite).length" :items="inviteActions(invite)" :content="{ align: 'end' }">
                  <Button v-bind="ROW_ACTIONS_BUTTON" :aria-label="`Actions for the invite to ${invite.email}`"><Icon :icon="ROW_ACTIONS_ICON" /></Button>
                </UDropdownMenu>
              </div>
            </li>
          </ul>
        </div>
      </section>
    </div>

    <UModal v-model:open="inviteOpen" :title="`Invite to ${current?.name ?? 'the workspace'}`">
      <template #body>
        <form id="invite-member" class="flex flex-col gap-5" @submit.prevent="submitInvite">
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="invite-email">Email</label>
            <Input id="invite-email" v-model="inviteEmail" type="email" autocomplete="off" required autofocus placeholder="name@company.com" />
          </div>
          <div v-if="isOwner" class="flex flex-col gap-1.5">
            <span class="text-xs font-medium text-(--ui-text-muted)">Position</span>
            <div class="inline-flex w-fit rounded-md p-0.5 shadow-hairline" role="radiogroup" aria-label="Position">
              <button
                v-for="position in POSITIONS"
                :key="position.value"
                type="button"
                role="radio"
                :aria-checked="invitePosition === position.value"
                class="inline-flex h-7 items-center rounded px-3 text-sm transition-colors"
                :class="invitePosition === position.value ? 'bg-(--ui-bg-elevated) text-(--ui-text-highlighted)' : 'text-(--ui-text-muted) hover:text-(--ui-text)'"
                @click="invitePosition = position.value"
              >
                {{ position.label }}
              </button>
            </div>
          </div>
          <p v-if="inviteError" class="text-sm text-(--ui-error)" role="alert">{{ inviteError }}</p>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="inviteOpen = false">Cancel</Button>
          <Button type="submit" form="invite-member" :loading="inviting" :disabled="!inviteEmail.trim()">Send invite</Button>
        </div>
      </template>
    </UModal>

    <ConfirmModal
      v-model:open="removeOpen"
      :title="leaving ? `Leave ${current?.name ?? 'the workspace'}?` : `Remove ${removing?.name || removing?.email || 'them'}?`"
      :description="leaving ? 'You lose access to its dashboards, queries and telemetry until someone invites you again.' : 'They lose access to this workspace at once.'"
      :confirm-label="leaving ? 'Leave' : 'Remove'"
      :busy="removeBusy"
      @confirm="removeMember"
    />
    <ConfirmModal
      v-model:open="revokeOpen"
      :title="`Revoke the invite for ${revoking?.email ?? ''}?`"
      description="The link stops working. You can invite them again."
      confirm-label="Revoke"
      :busy="revokeBusy"
      @confirm="revoke"
    />
  </div>
</template>
