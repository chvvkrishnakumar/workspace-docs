# Workspace Docs

A collaborative document editor with rich-text formatting, autosave, UTF-8 text import, and document sharing by email. Share a document with a registered user in any workspace, or invite someone to join your workspace.

## Run locally

### 1. Install the prerequisites

Install Bun for the API, Node.js with npm for the frontend, the PostgreSQL server tools (`initdb`, `pg_ctl`, `pg_isready`), and a working MinIO server. The commands below use a macOS or Linux shell. [Bun installation](https://bun.sh/docs/installation) · [Node.js downloads](https://nodejs.org/en/download) · [PostgreSQL downloads](https://www.postgresql.org/download/) · [MinIO Community installation](https://github.com/minio/minio#install-from-source)

If you already have PostgreSQL and MinIO running, point the environment file at those services and skip step 3. The example uses isolated local instances on ports **15433** and **19200**.

### 2. Configure the environment

From the repository root, create the local environment file if it is missing.

```sh
if [ ! -f backend/.env ]; then
  (umask 077; cp backend/.env.example backend/.env)
fi
openssl rand -hex 32
```

For a new setup, open `backend/.env`, set `BETTER_AUTH_SECRET` to the generated value, and replace the example PostgreSQL and MinIO passwords. Keep this file private. Use a URL-safe database password or percent-encode it in `DATABASE_URL`.

| Variable | Local example | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://workspace_docs:<password>@127.0.0.1:15433/workspace_docs` | PostgreSQL connection for accounts, sessions, and workspace membership. |
| `BETTER_AUTH_SECRET` | Output of `openssl rand -hex 32` | Secret used by Better Auth to secure sessions. |
| `BETTER_AUTH_URL` | `http://localhost:3000` | API URL used by Better Auth. |
| `FRONT_END_URL` | `http://localhost:5174` | Browser origin used for auth and invitation links. |
| `SERVER_HOST`, `PORT` | `127.0.0.1`, `3000` | API bind address and port. |
| `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_USE_SSL` | `127.0.0.1`, `19200`, `false` | MinIO S3 API host, port, and TLS setting. The host has no scheme. |
| `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` | `workspace-docs`, your local MinIO password | Credentials the API uses to access MinIO. |
| `MINIO_BUCKET`, `MINIO_DOCUMENTS_BUCKET` | `workspace-uploads`, `workspace-documents` | Separate buckets for generic uploads and private documents. Use different names for these buckets. |
| `MINIO_REGION` | `us-east-1` | MinIO region. Keep the example value for the local server. |

The app creates missing buckets when the MinIO credentials allow it. For pre-created buckets, grant the API account the list, read, and write permissions it needs, and keep the document bucket private.

**Optional settings.** SMTP email delivery uses `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_SECURE` (default `false`), `SMTP_USER`, `SMTP_PASS`, and `EMAIL_FROM` (defaults to `SMTP_USER`). Leave SMTP unset to use copyable invitation links. Keep `NODE_ENV=development` for local demo seeding.

The frontend runs with its default Vite proxy and needs no environment file for a fully local setup. If you change the API port, start Vite with `DOCUMENTS_API_TARGET=http://localhost:<port> npm run dev -- --strictPort` and update `PORT` and `BETTER_AUTH_URL` in the backend. If you change the frontend port, update `FRONT_END_URL` to match. Use `localhost` consistently in browser URLs for local sign-in.

To test the local frontend against the hosted API, put the following in the ignored `frontend/.env.local` and restart Vite. The browser still calls `/api` on localhost, and Vite proxies those requests to the hosted server. The hosted API must allow your local frontend origin. Remove this override or set `DOCUMENTS_API_TARGET=http://localhost:3000` to switch back to the local API.

```dotenv
DOCUMENTS_API_TARGET=https://workspacedoc.duckdns.org
VITE_API_BASE_URL=
```

### 3. Start PostgreSQL and MinIO

**PostgreSQL.** Run these commands from the repository root. On first setup, `initdb` prompts for the password for `workspace_docs`. Enter the same password used in `DATABASE_URL`.

```sh
if [ ! -f .local/postgres/PG_VERSION ]; then
  mkdir -p .local/postgres
  initdb -D "$PWD/.local/postgres" -U workspace_docs \
    --auth=scram-sha-256 --pwprompt --encoding=UTF8 --no-locale
fi
pg_ctl -D "$PWD/.local/postgres" -l "$PWD/.local/postgres/server.log" \
  -o "-h 127.0.0.1 -p 15433" -w start
pg_isready -h 127.0.0.1 -p 15433
```

If this cluster is already running, skip the `pg_ctl start` command.

**MinIO.** In a separate terminal at the repository root, run the server and keep it open.

```sh
mkdir -p .local/minio
(
  . backend/.env
  export MINIO_ROOT_USER="$MINIO_ACCESS_KEY"
  export MINIO_ROOT_PASSWORD="$MINIO_SECRET_KEY"
  exec minio server "$PWD/.local/minio" \
    --address "$MINIO_ENDPOINT:$MINIO_PORT" \
    --console-address 127.0.0.1:19201
)
```

In another terminal, check that MinIO is ready.

```sh
curl -fsS http://127.0.0.1:19200/minio/health/ready
```

The local data directories are `.local/postgres` and `.local/minio`. Reuse these directories when restarting to keep accounts and documents.

### 4. Install dependencies and start the app

**Terminal 1** (from the repository root)

```sh
cd backend
bun install --frozen-lockfile
bun run db:migrate
bun run seed:demo
bun run dev
```

`db:migrate` creates the configured database if it is missing and applies pending migrations. For automatic creation, the PostgreSQL role needs `CREATEDB` and access to the `postgres` maintenance database. When using a pre-created database, the role needs permission to apply migrations there. `bun run dev` runs migrations again before starting the watcher. Use `bun run start` for startup without file watching. Demo seeding is optional and needs the migrations to run first.

**Terminal 2** (from the repository root)

```sh
cd frontend
npm ci
npm run dev -- --strictPort
```

Open [Workspace Docs](http://localhost:5174/). The API documentation is available in [Swagger UI](http://localhost:3000/documentation) and [OpenAPI JSON](http://localhost:3000/documentation/json).

## Try the main flows

Seeded accounts share the **Editorial Workspace**. Their local demo password is `LocalDemo2026!`.

| Account | Use |
| --- | --- |
| `alex@example.test` | Create, format, import, and share documents. Alex is a workspace owner. |
| `sam@example.test` | Open and edit documents shared by Alex. Sam is a workspace member. |

1. **Create and reopen a document.** Sign in as Alex, click **New document**, rename it, and add headings, bold, italic, underline, or lists. Wait for **All changes saved** and refresh.
2. **Import a file.** Click **Import .txt** and choose a UTF-8 text file up to 128 KB. Its content opens as a new editable document.
3. **Share a document.** Click **Share** and enter Sam’s email. Sign in as Sam in a separate browser profile or private window and open **Shared with me**. Edit the document and refresh to verify the change. To try cross-workspace sharing, register another account, create its own workspace, and share a document with that email.
4. **Invite a workspace member.** As an owner or admin, click **Invite people** in the sidebar and copy the link. Open the link in another browser session, sign in or sign up with the invited email, then click **Accept invitation**. The recipient joins the existing workspace directly.

## Checks and troubleshooting

Run from the repository root.

```sh
(cd backend && bun test)
(cd frontend && npm run typecheck && npm run build)
```

The automated tests cover private access, cross-workspace sharing and peer isolation, formatting persistence, stale updates, and text import validation.

| Symptom | What to check |
| --- | --- |
| PostgreSQL connection or password error | Run `pg_isready` on the port in `DATABASE_URL` and confirm the URL’s role and password match the running cluster. |
| Permission denied when creating the database | Use a role with `CREATEDB` or have the database created for the application role before running migrations. |
| Documents return 503 | Check MinIO readiness and credentials. Use the S3 API port, and verify that the uploads and document bucket names differ. |
| Sign-in fails after changing ports | Confirm the Vite proxy target, `BETTER_AUTH_URL`, and `FRONT_END_URL` match the running services. |
| Invitation email does not arrive | Copy the link from **Invite people**. The recipient must sign in with the exact invited email. |

To stop the app, press **Ctrl+C** in the frontend, backend, and MinIO terminals. Stop the local PostgreSQL cluster from the repository root with `pg_ctl -D "$PWD/.local/postgres" -w stop`.

## Architecture and scope

- **Frontend** — React, Vite, TanStack Router and Query, and the Tiptap editor.
- **API** — Fastify and the existing CRUD route generator supply validation and OpenAPI definitions. Better Auth handles sessions and membership with PostgreSQL.
- **Persistence** — A private MinIO bucket stores document bodies, titles, owners, and grants. A recipient-specific index locates documents shared across workspaces. Each request checks the document grant. PostgreSQL locks and per-document revisions protect updates from overwriting a newer save.
- **Scope** — Editing is asynchronous. Real-time co-editing, version history, comments, and formats beyond plain-text import are outside this build.

## AI workflow

Codex helped trace the existing codebase, extend the CRUD generator, implement the editor, and design test cases. The initial MinIO conditional-write approach was replaced with PostgreSQL-backed update serialization after reviewing the existing SDK and local MinIO build. Verification used automated tests, type checks, live API requests, Swagger inspection, and browser walkthroughs.
