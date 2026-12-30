# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

Phases 1 to 4 are built, and the first part of Phase 5: messages between the CPA and the client. The live view of an interview and stepping in are not built. Nothing has been deployed to Azure yet. See the phases in `docs/PLAN.md`.

- `docs/PLAN.md` holds the tech stack, the modules, the MVP scope and the phases.
- `docs/COMPLIANCE.md` holds the compliance research and the open questions for counsel.
- `docs/CPA-QUESTIONS.md` holds the open questions for the CPA this is built for. Add a question there when a choice depends on their practice.
- **Decided:**
  - The stack in `docs/PLAN.md` is approved: TypeScript, Next.js, Azure (U.S. regions), PostgreSQL.
  - One repository with separate services.
  - The client interview uses Cerebras Inference.
  - Sign-in uses Clerk. MFA is deferred to after the MVP, but must be on before any real client data (see `docs/PLAN.md`, After the MVP). Clerk replaced Microsoft Entra External ID, which could not be set up on the user's accounts.
- Do not add other languages, frameworks, AI providers or hosting without asking the user.

## Commands

Node 26 runs the TypeScript sources directly, so there is no build step. Tests need the local Postgres running.

```sh
npm install
npm run db:up                  # local Postgres on localhost:5433 (docker compose)
npm run setup:dev              # one time: writes services/*/.env and .dev/ (--auth=clerk for the Clerk dev instance)
npm run dev                    # run every service with restart on change (ports 4101-4112)
node scripts/dev-add-documents.ts --service=messaging   # or summary, tax-engine, or forms: adds a newer service to an older local setup; only adds, never replaces keys
node scripts/dev-sample-forms.ts   # made-up tax forms to upload, in .dev/sample-forms (the stand-in reader knows only these)
node scripts/smoke.ts          # end-to-end flow against running services; needs a fresh database
npm run typecheck              # tsc over the whole repository
npm test                       # every package
cd services/case && npx vitest run test/case.test.ts -t "facts"   # one file or test
npm run eval -- --profile single-w2        # interview evaluation on Cerebras (synthetic profiles; slow on the free tier)
npm run replay -- --report <file> --failure 0 --times 5   # replay a saved failed model request
PORTAL_DEMO=1 npm run dev -w @cpagent/client-portal       # client portal on :3000 with demo data; ?step=landing|join|consent|interview|secure|bank|slow|documents|finished
PORTAL_DEMO=1 npm run dev -w @cpagent/cpa-dashboard       # CPA dashboard on :3002 with demo data (without PORTAL_DEMO: real sign-in and services)
```

The client portal (`apps/client-portal`) follows `docs/DESIGN.md`. It has three routes only. `/` shows signed-out visitors the landing page, and steps signed-in clients through join, consent and the interview. `/welcome` always shows the landing page, and the CPAgent name in the top bar leads there. `/sign-in` is where "Get started" leads. In the interview, SSNs, dates of birth and bank numbers are entered under "Private details" at the top of the page, never in the chat; use that name in all client-facing text and in the agent's prompt. Its `app/api` routes are a server-side proxy to the services.

The CPA dashboard (`apps/cpa-dashboard`) is a separate app for the CPA: clients and invitations (`/`), one return with its computed Form 1040 lines and the filled IRS forms (`/cases/[caseId]`), its detailed summary to read or print (`/cases/[caseId]/summary`) and the consent wording (`/consent`). Code both apps need, the proxy checks above all, lives in `packages/web-kit` and must not be copied into an app.

Terraform has no local install here. Run it through Docker:

```sh
docker run --rm -v "$PWD/infra/terraform:/tf" -w /tf hashicorp/terraform:latest validate
```

The interview uses a fake model unless `.dev/cerebras.env` holds a line `CEREBRAS_API_KEY=...` (gitignored; rerun `npm run setup:dev -- --force` after adding it).

Deployment steps are in `docs/setup/azure-deploy.md`. Clerk setup is in `docs/setup/clerk.md`.

## Architecture

- **Layout.** npm workspaces:
  - `packages/contracts`: zod schemas for every service's requests and responses.
  - `packages/service-kit`: shared server code.
  - `packages/findings`: the rules for what in a return needs the CPA. The dashboard's list and the summary both use them, so they never disagree.
  - `services/<name>`: one deployable service each, with its own Postgres database.
- **Services never share tables.** They call each other over HTTP:
  - Each service defines what it needs from others in `src/ports.ts`, as an interface with an HTTP implementation.
  - Tests replace the ports with stubs.
  - Each service has `src/app.ts` (`buildApp(deps)`, testable), `src/main.ts` (wires the real dependencies through `runService`), `src/store.ts` (SQL) and `migrations/*.sql`. Migrations run in name order and are never edited after they are applied; add a new one instead.
- **Auth** (`service-kit/src/auth.ts`):
  - Users send Clerk session tokens (`Authorization: Bearer`). A service verifies the token with Clerk's public key, checks the issuer and the requesting origin (`azp`), checks the `mfa` claim when `AUTH_MFA_CLAIM` is set (off until MFA is turned on after the MVP), then asks the identity service to map `sub` to a user id, tenant and role (`client` or `cpa`).
  - Service-to-service calls send a 60-second Ed25519 token in `x-service-authorization`, signed with the calling service's own key. Each service accepts only the callers whose public keys it was given.
  - Routes declare access with `guard.user([...roles])`, `guard.service([...names])` or `guard.userOrService(...)`.
- **Case access.** `assertCaseAccess`: a CPA may act on any case in their tenant, and a client only on their own. Other users get 404, not 403.
- **Audit.** Every user read and every write is recorded through `AuditPort`:
  - Writes call `audit.record` inside the database transaction, so a failed audit rolls the write back.
  - A vault reveal is audited before the value is returned.
  - Audit metadata holds ids, keys and statuses, never values.
  - The audit service's table is append-only (database triggers) and hash-chained.
- **Identifiers.** `findIdentifiers` (`service-kit/src/sensitive.ts`) rejects anything that looks like an SSN, ITIN or bank number. It applies to facts and audit metadata, and the llm-gateway will use it too.
  - Real values go only to the vault service. It encrypts each one with its own data key, wrapped by a Key Vault key (a local key in development).
  - Everywhere else uses placeholders such as `[SSN:taxpayer]`.
- **IRS forms.** `services/forms` fills the official PDFs in `services/forms/templates/<year>`, one map of field names per year (`src/years`). It asks the vault for real values only while it makes a file, and stores nothing.
  - What stays blank is always listed with the reason. Text is never cut off or partly filled in.
  - A new version of an IRS form needs its field map checked by eye: write each line's number into its own field and look at the page.
- **Summary.** `services/summary` puts the detailed summary together from recorded data by fixed rules, when it is asked for. No model writes any of it, and it is not stored.
- **Messages.** `services/messaging` holds the messages between the CPA and the client, one thread per return. They are apart from the interview: no other service may read them, so they never reach the AI model.
  - Both apps use the same hook, routes and demo data from `packages/web-kit` (`useMessages.ts`, `message-routes.ts`, `demo-messages.ts`).
  - The pages ask every 15 or 60 seconds how many messages are unread. That count holds no words and is not audited. Reading a thread always is.
- **TypeScript rules** (required by Node type stripping, enforced by `erasableSyntaxOnly`):
  - No enums, namespaces or constructor parameter properties.
  - Import local files with the `.ts` extension.
  - Use `import type` for type-only imports.

## What CPAgent is

CPAgent is a website that helps CPAs prepare their clients' tax returns. An AI agent interviews the CPA's client, reads the documents the client uploads and fills out the tax return. The CPA gets the completed return and a detailed summary, and does the professional work from there: review, judgment, sign-off and filing.

## Scope

**Current target: the MVP.** It serves one CPA working alone, not a firm.
- No firm accounts, no firm admin role, no multiple CPAs, no billing.
- Output is a filled IRS PDF only. Exports to tax software come after the MVP.
- Keep a firm or tenant ID in the data model so firms can be added later without a migration. Do not build firm features.

For the product as a whole:
- Federal individual return only: Form 1040 and its schedules and supporting forms.
- State returns and business returns (1120, 1120-S, 1065, etc.) are out of scope for now. Keep the design open to them, but do not build for them yet.
- CPAgent does not file returns. Filing is the CPA's job.

## Roles

**Client (taxpayer)**
- The only person who talks to the agent.
- Can upload documents (W-2s, 1099s, prior-year returns, etc.) for the agent to read.
- Can stop an interview partway through and come back later without losing progress.

**CPA**
- Has direct contact with the client through in-app messaging, separate from the agent interview. Messages are client tax data and get the same protection as the rest of it (see Security and compliance).
- Can watch an interview while it is in progress and step in if the client needs help.
- Gets the result of the interview: the filled return and the detailed summary.
- Gets a filled IRS PDF. (After the MVP: can choose an export to their tax software instead.)

**Agent**
- An expert in federal individual tax. It knows which follow-up questions a client's answers call for. For example, rideshare income leads to questions about mileage, expenses and 1099-Ks, and to Schedule C and Schedule SE.
- Only gathers facts and fills in forms. It does not give the client tax advice, recommend tax positions or tell the client what they owe.

## Rules for the agent

- Every value on the return must trace to a specific client answer or a specific uploaded document. The agent must never invent or guess a value.
- When information is missing, unclear or contradictory, the agent records it as an open question or a flagged item instead of filling the line.
- When values come from an uploaded document, the summary must show which document they came from. Any value read from a document with uncertainty must be flagged for the CPA.
- Suggestions (for example, a credit or deduction the client may qualify for) go only in the detailed summary for the CPA, never to the client. Include a suggestion only when it is certain given the facts collected, and state the facts and the rule it rests on. If there is any doubt, leave it out or make it an open question.

## The detailed summary

The summary is written for the CPA and must contain:

1. **Reasoning:** why the agent chose each form and filled each line the way it did, with the source of each value.
2. **Flagged items:** anything the CPA should look at closely, such as unusual entries, low-confidence document readings or answers that conflict.
3. **Missing documents:** documents the client's answers suggest exist but were not uploaded.
4. **Open questions:** questions the agent could not resolve with the client.
5. **Suggestions:** only the certain ones described above.

## Security and compliance

The system holds highly sensitive data: Social Security numbers, income and bank details. The research is in `docs/COMPLIANCE.md`. Its conclusions still need an attorney's review, and the user has asked for help with this area, so raise compliance whenever a design choice depends on it. These rules apply now:

- All client data is stored and processed in the United States only (IRC Section 7216 location rules).
- SSNs, ITINs, full bank account and routing numbers, and dates of birth never go into an AI model prompt. They live in a separate encrypted vault, and the model sees placeholders.
- No real client data goes to Cerebras or any other vendor until the gating items in `docs/COMPLIANCE.md` are met. Use synthetic data in development and tests, never real client data.
- Build to the full FTC Safeguards Rule: encryption in transit and at rest, MFA for every user, clients and CPAs (deferred until after the MVP, but required before any real client data), need-to-know access (each client sees only their own case), and audit logging of user activity.
- Logs, error reports and analytics must not contain client tax data.
- No client interview starts until a signed Section 7216 consent is recorded. The consent wording comes from counsel.

## Code guidelines

- **No monolithic codebase.** One repository, separate services: each service owns its data and deploys on its own, and services talk only through the interfaces in `packages/contracts`, never through each other's tables. The service list is in `docs/PLAN.md`.
- **Do not use emojis** anywhere: code, comments, UI text, docs, commit messages or agent output.
- **Review every backend change for bugs with the code-review plugin.** This covers anything under `services/`, `packages/`, `scripts/` or `infra/`.
  - Run the review after writing the code and before calling the work done.
  - Fix the bugs it confirms, then run `npm run typecheck` and `npm test` again.
  - Tell the user what the review found and what was fixed. If a finding was left unfixed, say so and why.

## Git and GitHub

- **Claude does not merge code.** No merging of branches or pull requests, locally or on GitHub. The user merges.
- **Claude does not post to GitHub.** That means no:
  - pushing;
  - opening, editing or commenting on pull requests or issues;
  - posting review comments (the code-review plugin's `--comment` option included);
  - creating releases or tags on the remote;
  - any other write to GitHub through `gh`, the API or the website.
- **Reading is allowed.** For example, `git log`, `git status`, `git diff`, `gh pr view`.
- **Local commits only when the user asks.**
