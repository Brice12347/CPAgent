# CPAgent

A website that helps a CPA prepare clients' federal individual tax returns. An AI agent interviews
the client, reads their documents and fills out Form 1040. The CPA gets the filled return and a
detailed summary. See `docs/PLAN.md` for the plan and `docs/COMPLIANCE.md` for the compliance
research.

**Never use real client data in development or tests.** Use made-up data only.

## Start here (for a new contributor or a new Claude session)

Read these in order:

1. `CLAUDE.md`:
   - the project rules: security and compliance, the agent's rules, the code-review requirement, and git (Claude never merges or posts to GitHub);
   - the architecture;
   - the commands.
2. `docs/PLAN.md`: the stack, the services, the MVP scope and the phases.
3. `docs/COMPLIANCE.md`: the IRC 7216, FTC Safeguards and vendor research, and the open questions for counsel.
4. The newest file in `log/`: what was done most recently and the next steps.
5. `docs/BUG-FIXES.md`: every bug found so far, how it was reproduced and how it was fixed. It explains why the interview agent works the way it does.
6. `docs/DESIGN.md`: the visual design of the client portal.
7. `docs/setup/`: the Clerk and Azure setup guides.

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
PORTAL_DEMO=1 npm run dev -w @cpagent/client-portal   # client portal with demo data on localhost:3000
```

Locally, sign-in tokens are signed with a development key instead of coming from Clerk. `npm run dev:token -- <subject>` prints one for a made-up user.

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
| `services/llm-gateway` | The only path to the AI model (Cerebras): redacts identifiers, retries rate limits, audits calls |
| `services/interview` | The client interview: transcript, the agent's turn loop and tools, the checklist, secure fields |
| `packages/eval` | Evaluation suite: synthetic profiles, a simulated client, scoring, and replay of failed model requests |
| `apps/client-portal` | The client's website (Next.js, Clerk): sign-in, join, consent and the interview |
| `infra/terraform` | Azure environment |
| `docs/setup` | Clerk and Azure deployment guides |
