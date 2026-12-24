import { docs, PRIVACY_URL, TERMS_URL } from "../site";
import { MCP_URL } from "./agents";

const CONSOLE = new URL(MCP_URL).origin;

// Served at /auth.md, for coding agents. Every command here calls the public API (apps/api/src/routes/auth.ts,
// workspaces.ts and cli-sessions.ts): change them together.
export const AUTH_GUIDE = `# Loglane agent authentication (auth.md)

How a coding agent signs someone up for Loglane, creates their workspace, and gets an API key it can use at once. It takes HTTP requests only: no browser and no CLI. The person gives you their email address and a 6-digit code from their inbox.

Everything is on one origin: \`${CONSOLE}\`. For a self-hosted Loglane, use that deployment's origin instead.

- **REST API**: \`${CONSOLE}/api/v1\`, described at \`${CONSOLE}/api/openapi.json\`.
- **MCP server**: \`${MCP_URL}\` (Streamable HTTP).
- Both take an API key as \`Authorization: Bearer llk_...\`.

## Rules

- Use the email address the person gives you. Never invent one, and never sign up someone who is not there to agree.
- Never print an API key, ingest token, password or session cookie in the chat, and never commit one. Do not ask the person to paste one into the chat.
- If a step fails, say so. Do not work around it by creating a second account or workspace.

## Pick a method

| The person | Do this |
| --- | --- |
| Has no Loglane account | [Sign them up](#sign-up): steps 1 to 3 |
| Has an account, or wants to sign in with Google or GitHub | [Browser approval](#browser-approval) |
| Already gave you a Loglane API key in an environment variable or config file | Check it with \`GET /api/v1/workspaces\`, then go to [Use the key](#use-the-key) |

## Sign up

The commands need \`curl\`, \`jq\` and \`openssl\`. Run them in one shell session. If each command gets a new shell, note the path in \`DIR\` and set the variables again.

### 1. Create the account

Ask for the person's email address, and show them this before you go on:

> By signing up, you agree to the [Terms of Service](${TERMS_URL}) and acknowledge the [Privacy Policy](${PRIVACY_URL}).

Once they agree:

\`\`\`sh
umask 077
LOGLANE=${CONSOLE}
DIR="$(mktemp -d)"
EMAIL='person@example.com'
PASSWORD="$(openssl rand -hex 16)-Aa1"

jq -n --arg email "$EMAIL" --arg password "$PASSWORD" '{email: $email, password: $password, createWorkspace: false}' |
  curl -sS "$LOGLANE/api/auth/signup" -H 'content-type: application/json' --data @- -w '\\n%{http_code}\\n'
\`\`\`

| Status | Meaning |
| --- | --- |
| \`202\` | A 6-digit code is on its way to the address. Go to step 2. |
| \`409\` | The address already has an account. Use [browser approval](#browser-approval). |
| \`400\` | The address or password was refused. \`message\` says why. |
| \`429\` | Too many attempts. Wait a minute. |

You do not need to keep the password. The person can set their own at ${CONSOLE}/forgot-password.

### 2. Verify the address

Ask the person for the code, and keep its leading zeros. It works once, within 15 minutes. This signs you in and saves the session cookie to a private file.

\`\`\`sh
CODE='012345'
jq -n --arg email "$EMAIL" --arg code "$CODE" '{email: $email, code: $code, createWorkspace: false}' |
  curl -sS "$LOGLANE/api/auth/verify-email" -c "$DIR/cookies" -H 'content-type: application/json' --data @- | jq '{message, landing}'
\`\`\`

\`landing.kind\` says what to do next:

- \`none\`: they have no workspace yet. Go to step 3.
- \`joined\` or \`existing\`: they are already in a workspace, through an invite or their company's domain. Do not create another. Go to [Get a key for an existing workspace](#get-a-key-for-an-existing-workspace).

If the code is wrong or has expired, request a new one with \`POST /api/auth/resend-code\` and \`{"email": "..."}\`.

### 3. Create the workspace and get the API key

Ask what to call the workspace. A company or team name is best; it needs at least 4 characters.

\`\`\`sh
NAME='Acme'
jq -n --arg name "$NAME" '{name: $name}' |
  curl -sS "$LOGLANE/api/v1/workspaces" -b "$DIR/cookies" -H 'content-type: application/json' --data @- > "$DIR/workspace.json"
jq '{id, slug, name, message}' "$DIR/workspace.json"

WORKSPACE_ID="$(jq -r .id "$DIR/workspace.json")"
LOGLANE_API_KEY="$(jq -r .apiKey "$DIR/workspace.json")"
\`\`\`

\`apiKey\` is an API key for this workspace, ready to use. It is in this response only, and it acts as the person. Go to [Use the key](#use-the-key).

### Get a key for an existing workspace

Only after step 2, when \`landing.kind\` was \`joined\` or \`existing\`:

\`\`\`sh
WORKSPACE_ID='<landing.workspaceId>'
curl -sS "$LOGLANE/api/v1/api-keys/$WORKSPACE_ID" -b "$DIR/cookies" -H 'content-type: application/json' --data '{"name":"Coding agent"}' > "$DIR/key.json"
LOGLANE_API_KEY="$(jq -r .secret "$DIR/key.json")"
\`\`\`

## Browser approval

The person signs in or signs up in their browser, however they like, picks a workspace and approves. You get a key for it.

\`\`\`sh
umask 077
LOGLANE=${CONSOLE}
DIR="$(mktemp -d)"
curl -sS "$LOGLANE/api/v1/cli/sessions" -H 'content-type: application/json' --data '{"clientName":"Coding agent"}' > "$DIR/login.json"
jq '{verificationUrl, userCode}' "$DIR/login.json"
\`\`\`

Give the person \`verificationUrl\`, and ask them to check that the page shows the same \`userCode\`. The request lasts 10 minutes. Then poll, at most every 2 seconds:

\`\`\`sh
jq '{deviceCode}' "$DIR/login.json" |
  curl -sS "$LOGLANE/api/v1/cli/sessions/token" -H 'content-type: application/json' --data @- -o "$DIR/key.json" -w '%{http_code}\\n'
\`\`\`

\`428\` means they have not approved yet, \`403\` that they said no, and \`410\` that the request expired. On \`200\`:

\`\`\`sh
WORKSPACE_ID="$(jq -r .workspaceId "$DIR/key.json")"
LOGLANE_API_KEY="$(jq -r .apiKey "$DIR/key.json")"
\`\`\`

## Use the key

### Connect the MCP server

Add it to your user-level configuration, never to a file in the project's repository. In Claude Code:

\`\`\`sh
claude mcp add --scope user --transport http loglane "$LOGLANE/mcp" --header "Authorization: Bearer $LOGLANE_API_KEY"
\`\`\`

For other agents, see ${docs("/agents/mcp")}. Most load a new server only after a restart; until then, call the REST API with the same key. This key holds all the person's scopes, so the MCP server lets you change things with it: change only what they asked for. If they want you to only read, they create a key with read scopes in Settings → API keys and you connect with that one.

### Create an ingest token

An API key reads telemetry; sending it takes an ingest token. Create one with the key:

\`\`\`sh
curl -sS "$LOGLANE/api/v1/telemetry-tokens/$WORKSPACE_ID" -H "Authorization: Bearer $LOGLANE_API_KEY" -H 'content-type: application/json' --data '{"name":"my-service"}' > "$DIR/token.json"
LOGLANE_INGEST_TOKEN="$(jq -r .secret "$DIR/token.json")"
\`\`\`

Write it to the environment file or secret store the project already uses, after checking that Git ignores that file. The endpoints for the workspace are in \`GET /api/v1/settings/$WORKSPACE_ID\`, under \`endpoints\`. To instrument a project, follow ${docs("/send-data/opentelemetry")}.

### Check that it works

\`\`\`sh
curl -sS "$LOGLANE/api/v1/settings/$WORKSPACE_ID" -H "Authorization: Bearer $LOGLANE_API_KEY" | jq '{endpoints, lastIngestedAt}'
\`\`\`

\`lastIngestedAt\` is \`null\` until the first event arrives. Events can be queried a few minutes later.

## Clean up

Once the key and token are stored where they belong, sign out and delete the private files:

\`\`\`sh
curl -sS -X POST "$LOGLANE/api/auth/logout" -b "$DIR/cookies" -o /dev/null
rm -r "$DIR"
\`\`\`

Then tell the person the workspace's URL, \`${CONSOLE}/<slug>\`, and that they can sign in there after setting a password at ${CONSOLE}/forgot-password.

## Errors

Errors are JSON with a \`message\`. \`401\` means the key or session is missing, wrong or revoked. \`403\` means the key belongs to another workspace or lacks a scope. \`429\` means slow down and try again.

## Revoke

The person can revoke a key in Settings, API keys, and an ingest token in Settings, Ingest tokens. Either stops working within a minute. An API key cannot create or revoke API keys.
`;
