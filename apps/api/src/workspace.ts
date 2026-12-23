import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import type { Context } from "hono";
import type { RouteEnv } from "./routes/types";

// The Durable Object of the workspace `authorize` resolved for this request.
export function workspaceStub(c: Context<RouteEnv>) {
  return getWorkspaceStub(c.env, c.get("workspace").id);
}

// The user id to record as createdBy / lastEditedBy (an API key records the person who made it).
export function actorId(c: Context<RouteEnv>): string {
  return c.get("user").id;
}
