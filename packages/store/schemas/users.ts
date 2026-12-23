import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const USER_SOURCES = ["email", "github", "google"] as const;
export type UserSource = (typeof USER_SOURCES)[number];

// The people who sign in: one row per email, with the GitHub and Google
// accounts that signed in as it. `password` is a PBKDF2 hash, null for someone who only ever used a
// provider. Email sign-ups start unverified and cannot sign in until a code sent to the address is entered.
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name"),
    avatarUrl: text("avatar_url"),
    githubId: text("github_id").unique(),
    googleId: text("google_id").unique(),
    password: text("password"),
    source: text("source").$type<UserSource>().notNull(),
    emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [check("users_source_check", sql`${table.source} IN ('email', 'github', 'google')`)],
);

// A signed-in browser. The id is the SHA-256 of the cookie's token, so a leaked table opens nothing.
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [index("sessions_user_idx").on(table.userId)],
);

export const EMAIL_CODE_PURPOSES = ["verify", "reset"] as const;
export type EmailCodePurpose = (typeof EMAIL_CODE_PURPOSES)[number];

// A 6-digit code sent by email: to verify the address, or to reset the password. One live code per user
// and purpose; a new one replaces it. `attempts` counts wrong guesses, so a code cannot be brute-forced.
export const emailCodes = sqliteTable(
  "email_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose").$type<EmailCodePurpose>().notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [index("email_codes_user_idx").on(table.userId, table.purpose), check("email_codes_purpose_check", sql`${table.purpose} IN ('verify', 'reset')`)],
);
