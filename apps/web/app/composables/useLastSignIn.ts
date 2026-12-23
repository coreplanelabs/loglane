export type SignInMethod = "google" | "github" | "email";
const METHODS: SignInMethod[] = ["google", "github", "email"];

// How this browser last signed in, so the sign-in page can point it out. Kept after signing out.
export function useLastSignIn() {
  const cookie = useCookie<string | null>("last_sign_in", { maxAge: 60 * 60 * 24 * 365, path: "/", sameSite: "lax" });
  const last = computed(() => METHODS.find((method) => method === cookie.value) ?? null);
  const remember = (method: SignInMethod) => {
    cookie.value = method;
  };
  return { last, remember };
}
