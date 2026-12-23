import { AlertCircleIcon } from "~/utils/icons";

// The app's confirm dialog, in place of the browser's window.confirm: a modal in the app's style, mounted
// once by ConfirmHost in the app layout. `confirm` resolves true when the user confirms and false when they
// cancel or dismiss it, so a route guard can `return await confirm(...)`.
export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  icon?: string;
};

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

export function useConfirm() {
  const pending = useState<Pending | null>("confirm-dialog", () => null);

  function confirm(options: ConfirmOptions): Promise<boolean> {
    // A dialog already open is answered "no" before the new one replaces it.
    pending.value?.resolve(false);
    return new Promise((resolve) => {
      pending.value = { icon: AlertCircleIcon, ...options, resolve };
    });
  }

  function settle(ok: boolean) {
    const current = pending.value;
    pending.value = null;
    current?.resolve(ok);
  }

  return { pending, confirm, settle };
}
