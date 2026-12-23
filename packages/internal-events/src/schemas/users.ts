import type { EmailCodePurpose, User, UserSource } from "@loglane/store/users";
import type { Event } from "./event";

export const userEventTypes = [
  "user.created",
  "user.updated",
  "user.deleted",
  "user.email_verified",
  "user.verification_code_sent",
  "user.logged_in",
  "user.login_failed",
  "user.logged_out",
  "user.password_reset_requested",
  "user.password_reset",
  "user.identity_linked",
  "user.session_activity_recorded",
  "session.created",
  "session.deleted",
] as const;

export type LoginMethod = UserSource;
export type LoginFailure = "wrong_password" | "unknown_email" | "unverified" | "rate_limited" | "oauth_denied" | "oauth_failed" | "invalid_code";

type UserEvent<Type extends string, Data extends Record<string, unknown> = { user: User }> = Event<Type, "user", Data>;

export type UserCreated = UserEvent<"user.created", { user: User; method: LoginMethod }>;
export type UserUpdated = UserEvent<"user.updated", { user: User; changes: string[] }>;
export type UserDeleted = UserEvent<"user.deleted">;
export type UserEmailVerified = UserEvent<"user.email_verified">;
export type UserVerificationCodeSent = UserEvent<"user.verification_code_sent", { user: User; purpose: EmailCodePurpose; emailed: boolean }>;
export type UserLoggedIn = UserEvent<"user.logged_in", { user: User; method: LoginMethod }>;
// The resource is the account when the email matched one, otherwise `unknown`.
export type UserLoginFailed = UserEvent<"user.login_failed", { method: LoginMethod; reason: LoginFailure; email: string | null }>;
export type UserLoggedOut = UserEvent<"user.logged_out", { userId: string | null }>;
export type UserPasswordResetRequested = UserEvent<"user.password_reset_requested">;
export type UserPasswordReset = UserEvent<"user.password_reset">;
// A GitHub or Google account signed in as an existing user for the first time.
export type UserIdentityLinked = UserEvent<"user.identity_linked", { user: User; provider: "github" | "google" }>;
// A session was renewed because it was used: at most once a day per session.
export type UserSessionActivityRecorded = UserEvent<"user.session_activity_recorded", { session: SessionReference }>;

// A session's reference is a prefix of its id (itself a hash of the cookie), never the token.
export type SessionReference = { ref: string; expiresAt: number };
export type SessionCreated = Event<"session.created", "session", { session: SessionReference; userId: string; method: LoginMethod | "cli" }>;
export type SessionDeleted = Event<"session.deleted", "session", { session: SessionReference; userId: string }>;

export type UserInternalEvent =
  | UserCreated
  | UserUpdated
  | UserDeleted
  | UserEmailVerified
  | UserVerificationCodeSent
  | UserLoggedIn
  | UserLoginFailed
  | UserLoggedOut
  | UserPasswordResetRequested
  | UserPasswordReset
  | UserIdentityLinked
  | UserSessionActivityRecorded
  | SessionCreated
  | SessionDeleted;
