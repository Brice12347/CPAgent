# CPAgent

A website that helps a CPA prepare clients' federal individual tax returns. An AI agent interviews
the client, reads their documents and fills out Form 1040. The CPA gets the filled return and a
detailed summary. See `docs/PLAN.md` for the plan and `docs/COMPLIANCE.md` for the compliance
research.

**Never use real client data in development or tests.** Use made-up data only.

## Requirements

- Node.js 26 or later (it runs the TypeScript sources directly; there is no build step)
- Docker, for the local Postgres database

## Local development

```sh
npm install
npm run db:up          # Postgres on localhost:5433
npm run setup:dev      # writes services/*/.env and .dev/ (local keys, bootstrap code)
npm run dev            # runs every service, restarting on changes
node scripts/smoke.ts  # end-to-end check against the running services (fresh database)
```

Locally, sign-in tokens are signed with a development key instead of coming from Entra External
ID. `npm run dev:token -- <subject>` prints one for a made-up user.

To start over with an empty database: `docker compose down -v && npm run db:up`.

## Checks

```sh
npm run typecheck                        # whole repository
npm test                                 # every package; needs the local database running
cd services/case && npx vitest run       # one service
npx vitest run test/case.test.ts -t "facts"   # one file or test name, from inside a service
```

## Layout

| Path | What |
|---|---|
| `packages/contracts` | Request and response schemas (zod) shared between services |
| `packages/service-kit` | Shared server code: auth, config, database, migrations, the identifier guard |
| `services/identity` | Accounts, roles, client invitations |
| `services/audit` | Append-only, hash-chained audit log |
| `services/case` | Tax cases and the facts recorded about them |
| `services/vault` | Encrypted SSNs, ITINs, bank numbers and dates of birth |
| `services/consent` | Section 7216 consent wording and signed consents |
| `infra/terraform` | Azure environment |
| `docs/setup` | Entra External ID and Azure deployment guides |
