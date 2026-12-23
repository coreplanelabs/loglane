import { Neuron } from "@loglane/neuron";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { migrate } from "drizzle-orm/durable-sqlite/migrator";
import type { DurableUsersBindings } from "./bindings";
import migrations from "./drizzle/migrations";
import type { UserDB } from "./operations/types";
import * as visits from "./operations/visits";
import * as schema from "./schemas";

// The app's settings for one person, wherever they sign in.
export interface UserPreferences {
  timezone?: "local" | "utc";
}

// One per person, named by the user id: what belongs to them across workspaces (their preferences and
// the workspaces they opened). Identity itself stays in D1.
export class DurableUser extends Neuron<DurableUsersBindings> {
  private readonly db: UserDB;

  constructor(ctx: DurableObjectState, env: DurableUsersBindings) {
    super(ctx, env);
    this.db = drizzle(ctx.storage, { schema, logger: false });
    ctx.blockConcurrencyWhile(async () => {
      await migrate(this.db as Parameters<typeof migrate>[0], migrations);
    });
  }

  protected override async recreateOwnSchema() {
    await migrate(this.db as Parameters<typeof migrate>[0], migrations);
  }

  async init(id: string) {
    await this.ctx.storage.put<string>("id", id);
  }

  async getIdentity(): Promise<{ id: string }> {
    const id = await this.ctx.storage.get<string>("id");
    if (!id) throw new Error("User is not initialised");
    return { id };
  }

  async getPreferences(): Promise<UserPreferences> {
    return (await this.ctx.storage.get<UserPreferences>("preferences")) ?? {};
  }

  async setPreferences(patch: UserPreferences): Promise<UserPreferences> {
    const next = { ...(await this.getPreferences()), ...patch };
    await this.ctx.storage.put<UserPreferences>("preferences", next);
    return next;
  }

  async recordWorkspaceVisit(workspaceId: string) {
    await visits.recordVisit(this.db, workspaceId);
  }

  async lastWorkspaceId(): Promise<string | null> {
    return (await visits.listVisits(this.db))[0]?.workspaceId ?? null;
  }

  async listWorkspaceVisits() {
    return visits.listVisits(this.db);
  }

  async forgetWorkspace(workspaceId: string) {
    await visits.forgetWorkspace(this.db, workspaceId);
  }
}
