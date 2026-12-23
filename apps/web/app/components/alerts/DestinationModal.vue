<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  type Destination,
  type DestinationEdit,
  type DestinationInput,
  DESTINATION_TYPE_ICONS,
  DESTINATION_TYPE_LABELS,
  DESTINATION_TYPES,
  type DestinationType,
  type EmailCapability,
} from "~/utils/alerts-types";
const wp = useWorkspacePath();

// Creates a destination of any type, or edits one. URLs are secret: an existing one is never shown, and
// leaving the field empty keeps it.
const props = defineProps<{ destination: Destination | null; email: EmailCapability | null; busy?: boolean }>();
const emit = defineEmits<{ create: [input: DestinationInput]; update: [id: string, edit: DestinationEdit] }>();
const open = defineModel<boolean>("open", { required: true });

const type = ref<DestinationType>("webhook");
const name = ref("");
const url = ref("");
const recipients = ref("");
const enabled = ref(true);
const formId = "destination-modal";

watch(open, (isOpen) => {
  if (!isOpen) return;
  const current = props.destination;
  type.value = current?.type ?? "webhook";
  name.value = current?.name ?? "";
  url.value = "";
  recipients.value = (current?.config.to ?? []).join(", ");
  enabled.value = current?.enabled ?? true;
});

const emailUnavailable = computed(() => props.email !== null && !props.email.available);
const typeItems = computed(() =>
  DESTINATION_TYPES.map((value) => ({ label: DESTINATION_TYPE_LABELS[value], value, icon: DESTINATION_TYPE_ICONS[value], disabled: value === "email" && emailUnavailable.value })),
);

const URL_HINTS: Record<Exclude<DestinationType, "email">, { label: string; placeholder: string; help: string }> = {
  webhook: {
    label: "Endpoint URL",
    placeholder: "https://example.com/hooks/loglane",
    help: "Loglane POSTs JSON, signed with x-loglane-signature. You get the signing secret once, after creating.",
  },
  slack: {
    label: "Incoming webhook URL",
    placeholder: "https://hooks.slack.com/services/…",
    help: "Create one in Slack under Apps, Incoming Webhooks, for the channel to post in.",
  },
  discord: { label: "Webhook URL", placeholder: "https://discord.com/api/webhooks/…", help: "In Discord: channel settings, Integrations, Webhooks, New Webhook, Copy URL." },
};

const addressList = computed(() =>
  recipients.value
    .split(/[\s,;]+/)
    .map((address) => address.trim())
    .filter(Boolean),
);

const problem = computed(() => {
  if (!name.value.trim()) return "Give it a name.";
  if (type.value === "email") {
    if (emailUnavailable.value && !props.destination) return "Email is not set up on this deployment.";
    if (addressList.value.length === 0) return "Add at least one email address.";
    return null;
  }
  if (!props.destination && !url.value.trim()) return "Enter the URL.";
  return null;
});

function submit() {
  if (problem.value) return;
  const current = props.destination;
  if (current) {
    const edit: DestinationEdit = { version: current.version, name: name.value.trim(), enabled: enabled.value };
    if (current.type === "email") edit.to = addressList.value;
    else if (url.value.trim()) edit.url = url.value.trim();
    emit("update", current.id, edit);
    return;
  }
  if (type.value === "email") emit("create", { type: "email", name: name.value.trim(), enabled: enabled.value, to: addressList.value });
  else emit("create", { type: type.value, name: name.value.trim(), enabled: enabled.value, url: url.value.trim() });
}
</script>

<template>
  <UModal v-model:open="open" :title="destination ? `Edit “${destination.name}”` : 'New destination'">
    <template #body>
      <form :id="formId" class="flex flex-col gap-4" @submit.prevent="submit">
        <div v-if="!destination" class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)">Type</label>
          <USelect v-model="type" :items="typeItems" class="w-full" />
          <p v-if="emailUnavailable" class="text-xs text-(--ui-text-muted)">Email destinations are not available. <NuxtLink :to="wp('/settings/destinations?enable=email')" class="underline underline-offset-2" @click="open = false">Enable email</NuxtLink></p>
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="destination-name">Name</label>
          <Input id="destination-name" v-model="name" maxlength="120" placeholder="On-call channel" />
        </div>
        <div v-if="type === 'email'" class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="destination-to">Recipients</label>
          <UTextarea id="destination-to" v-model="recipients" :rows="2" autoresize placeholder="oncall@example.com, team@example.com" class="w-full" />
          <p class="text-xs text-(--ui-text-muted)">Up to 20 addresses, separated by commas.<template v-if="email?.from"> Sent from {{ email.from }}.</template></p>
        </div>
        <div v-else class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="destination-url">{{ URL_HINTS[type].label }}</label>
          <Input id="destination-url" v-model="url" type="url" :placeholder="destination ? `Leave empty to keep the URL for ${destination.config.urlHost ?? 'this destination'}` : URL_HINTS[type].placeholder" />
          <p class="text-xs text-(--ui-text-muted)">{{ URL_HINTS[type].help }}</p>
        </div>
        <label class="flex items-center gap-2 text-sm text-(--ui-text-highlighted)">
          <USwitch v-model="enabled" />
          Enabled
        </label>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <p v-if="problem" class="mr-auto text-sm text-(--ui-text-muted)">{{ problem }}</p>
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button type="submit" :form="formId" :loading="busy" :disabled="!!problem">{{ destination ? "Save" : "Create" }}</Button>
      </div>
    </template>
  </UModal>
</template>
