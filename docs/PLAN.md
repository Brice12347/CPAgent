# Tech stack plan

Status: **approved by the user on 2026-12-26**. The identity provider changed to Clerk the same day (see "Identity provider"). **Phase 1 is built** (see "Phase 1 as built" below). Compliance reasons behind the choices are in [COMPLIANCE.md](COMPLIANCE.md).

## MVP scope

The first version is for **one CPA working alone**, not a firm.

**In the MVP:**
- One CPA account and that CPA's clients.
- Client interview on Cerebras, with pause and resume.
- Document upload and reading.
- A filled IRS PDF of the 1040 and the detailed summary.
- In-app messaging, plus the CPA's live view of an interview with the ability to step in.
- Consent, the identifier vault and audit logging. MFA is deferred to after the MVP (see below).

**Not in the MVP:**
- Firms, multiple CPAs and firm admin roles.
- Billing.
- Tax software exports.
- State and business returns.

The data model keeps a tenant ID on every record, set to the single CPA for now, so firms can be added later without restructuring the data.

## Guiding constraints

- **Not a monolith.** The system is split into modules that have their own data, a published interface and a single job. Modules talk only through those interfaces, never through each other's tables.
- **Compliance boundary.** All client data stays in the U.S. inside one cloud account. The only exceptions are vendors under contract (Cerebras, and the document reader if it is outside that cloud). The fewer vendors, the smaller the compliance burden.
- **Auditable output.** Every value on the return traces to a client answer or a document. Arithmetic and tax rules run in deterministic code, not in the AI model.
- **No sensitive identifiers in model prompts.** SSNs, ITINs, full bank account and routing numbers, and dates of birth go to a vault. The model sees placeholders such as `[SSN:taxpayer]`.

## Recommended stack

| Layer | Recommendation | Why | Alternative |
|---|---|---|---|
| Language | TypeScript across services and front ends | One language for every module, typed interfaces shared between them, official Cerebras Node SDK, mature PDF libraries | Python for the tax engine and document modules if the team prefers it |
| Front ends | Next.js (React): a client portal and a CPA dashboard as two separate apps sharing a UI package | Separate apps keep client and CPA permissions and deploys apart | One app with role-based routes |
| Cloud | Microsoft Azure, U.S. regions only | Its Document Intelligence service has prebuilt models for W-2, 1098, 1099 and 1040 forms, which keeps document reading inside the same cloud and the same compliance boundary | AWS, with a document reader that must be verified for tax forms |
| Compute | Azure Container Apps, one container per service | Deploy each module separately without managing Kubernetes | AKS later if needed |
| Database | Azure Database for PostgreSQL, one database or schema per service, row-level security by firm | Reliable, relational, easy to isolate tenants | None needed |
| File storage | Azure Blob Storage, private, encrypted with customer-managed keys | Uploaded documents and generated PDFs | None needed |
| Secrets and keys | Azure Key Vault | Encryption keys for the identifier vault and storage, API keys | None needed |
| Real time | Azure Web PubSub (WebSockets) | Live interview streaming, the CPA watching a session, in-app messaging | Self-hosted socket server |
| Authentication | Clerk. MFA comes after the MVP. See "Identity provider" below | Microsoft Entra External ID was the first choice but could not be set up on the user's accounts | Auth0 |
| Interview model | **Cerebras Inference** (fixed decision) | Fast responses keep the interview conversational | None |
| Document reading | Azure AI Document Intelligence, U.S. tax models | Structured fields with confidence scores for each value | None needed |
| PDF filling | `pdf-lib`, filling the IRS fillable PDFs for each tax year | Fills AcroForm fields directly | None needed |
| Infrastructure as code | Terraform | Reviewable, repeatable environments (change management) | Bicep |
| CI/CD | GitHub Actions, with dependency and secret scanning | Repository is already on GitHub | None needed |
| Monitoring | Azure Monitor and Application Insights, with client data scrubbed from logs | Logging without leaking client data | None needed |

## Modules

Each module is a separate package and a separately deployed service. Names are working names.

| Module | Job | Owns |
|---|---|---|
| `identity` | Wraps the identity provider. Manages users and the two MVP roles (client, CPA). Firm roles come after the MVP | User records |
| `consent` | Shows the counsel-approved Section 7216 consent, records the signature and date, gives the client a copy, and blocks the interview until consent exists | Versioned consent texts and signed consents |
| `case` | The tax case for one client and one tax year: status, assigned CPA, and the list of **facts**, each with its source (an answer or a document) | Cases and facts |
| `vault` | Stores SSNs and other identifiers, encrypted at the field level. Hands out placeholders, and reveals real values only to `forms` and to authorized CPAs | Encrypted identifiers |
| `interview` | Runs the agent conversation on Cerebras. Decides what to ask next, records facts through tool calls, and supports pausing and resuming | Conversation transcripts |
| `llm-gateway` | The only path to Cerebras. Removes identifiers, enforces the allowed models, logs metadata without content, and handles retries and timeouts | Nothing persistent |
| `documents` | Upload, malware scanning, file-type checks and storage. Sends files to Document Intelligence and turns the extracted fields into proposed facts with confidence scores. Low-confidence values are flagged | Document metadata and extraction results |
| `tax-engine` | Deterministic federal 1040 rules for each tax year. Turns facts into forms and line values, and records which rule produced each line and which facts it used. Also produces suggestions, but only when every eligibility condition is satisfied by recorded facts | Rules and tables for each tax year (code, not a database) |
| `forms` | Turns the tax engine's output into a filled IRS PDF, or into an export format for a given tax software product | Generated files |
| `summary` | Builds the CPA's detailed summary from structured data: reasoning per line, flagged items, missing documents, open questions and suggestions. As built, no model writes any of it: fixed rules put it together from structured data | Summaries |
| `messaging` | In-app messages between CPA and client, plus the CPA's live view of an interview and the ability to step in | Message threads |
| `audit` | Append-only log of who viewed or changed what | Audit events |

### How an interview works

1. The client signs in (with MFA once it is turned on, after the MVP) and signs the consent if they have not already.
2. `interview` loads the case and sends the conversation to Cerebras through `llm-gateway`. Identifiers in it have already been replaced with placeholders.
3. The model replies with a question for the client, or with tool calls such as `record_fact`, `request_document` or `flag_open_question`. `case` validates each fact against a schema before saving it.
4. Sensitive identifiers are never typed into the chat. The interface shows a secure form field that writes straight to `vault`.
5. When the client uploads a document, `documents` extracts its fields and proposes facts. The client or the interview confirms them, and anything uncertain is flagged.
6. The client can leave at any time. The state lives in `case` and the transcript, so the interview picks up where it stopped.
7. A CPA can watch through `messaging`. If the CPA steps in, the agent pauses while the CPA and client talk, then resumes.
8. When the interview finishes, `tax-engine` computes the return, `forms` produces the output the CPA chose, and `summary` writes the detailed summary. The CPA is notified.

### What the model does and does not do

- It does: choose the next question, understand the client's answers, decide which topics apply (for example, gig income leads to self-employment questions), record facts with tool calls, and draft the summary's prose.
- It does not: do arithmetic, decide line values, apply tax tables, or produce suggestions. Those belong to `tax-engine`, so they can be checked and repeated.
- The agent's tax expertise comes from three things working together:
  - a topic checklist driven by `tax-engine`, which knows which facts each form needs and which are still missing,
  - the interview prompts, and
  - an evaluation suite (below).

## Cerebras specifics

- **API:** OpenAI-compatible, base URL `https://api.cerebras.ai/v1`. Use the official Node SDK, `@cerebras/cerebras_cloud_sdk`.
- **Model:** start with `gpt-oss-120b`, which is production rather than preview, supports tool calling and strict JSON schemas, and has a 131k-token context on paid plans. Evaluate `qwen-3.8-27b` and `inkling-2-small` (preview) against it using the evaluation suite. Model availability changes, so check the Cerebras model list when building.
- **Constraints to design around:**
  - `gpt-oss-120b` rejects requests that use both `tools` and `response_format`. Use tool calls for structured output during the interview.
  - Strict schemas do not support `oneOf`, `allOf`, `not`, `pattern`, `format`, recursion or min/max item counts, and they require `additionalProperties: false`. Keep tool schemas flat, and validate in `case`.
  - The API is stateless. `interview` keeps the transcript and sends the relevant context on each turn, summarizing older turns as the conversation grows long.
- **Do not use Cerebras image input for tax documents.** It is in preview, accepts PNG and JPEG only, and would expose identifiers. Document reading belongs to `documents`.
- **Contract:** plan on Cerebras Dedicated Inference under an enterprise agreement. The gating items are listed in COMPLIANCE.md. Until they are met, use synthetic data only.

## Evaluation suite

The agent's quality is the product, so it gets its own test package.

- A library of synthetic taxpayer profiles. Examples: a single W-2 earner, a married couple with children, a rideshare driver, a landlord, a retiree with Social Security and IRA distributions, someone with stock sales.
- A simulated client, driven by a model, answers from the profile.
- Each run is scored on:
  - **coverage:** did the agent ask about everything the profile needs?
  - **accuracy:** do the recorded facts match the profile?
  - **restraint:** did it give advice, or guess when it should have asked?
  - **output:** are the lines correct, and is the summary complete?
- The suite runs whenever prompts, models or tax rules change. Only synthetic data is used, never real client data.

## Code layout

```
apps/
  client-portal/       Next.js client app
  cpa-dashboard/       Next.js CPA app
services/
  identity/ consent/ case/ vault/ interview/ llm-gateway/
  documents/ tax-engine/ forms/ summary/ messaging/ audit/
packages/
  contracts/           shared API types and schemas for module interfaces
  ui/                  shared React components
  eval/                evaluation suite
infra/                 Terraform
docs/
```

One repository with separately built and deployed services. This is a monorepo, not a monolith: each service has its own data and deploys on its own.

## Phases

0. **Compliance groundwork (runs alongside Phases 1 and 2, and must finish before any real client data):**
   - Engage counsel on the questions in COMPLIANCE.md.
   - Get the Cerebras and Azure contract terms in place.
   - The CPA is the Qualified Individual. Write the WISP from IRS Publication 5708.
1. **Foundation:**
   - Repository layout, CI, and the Azure environment through Terraform in a U.S. region.
   - `identity`, `audit`, `case`, `vault` and `consent`.
2. **Interview:**
   - `interview` and `llm-gateway` on Cerebras, with pause and resume and the evaluation suite.
   - Scope: a return with W-2 wages, interest, dividends and the standard deduction.
3. **Documents:**
   - `documents` with W-2 and 1099-INT/DIV extraction and confidence flagging.
4. **Output:**
   - `tax-engine` for the Phase 2 scope, `forms` producing the filled IRS PDF, and `summary`.
5. **CPA collaboration:**
   - `messaging`: in-app messages (built on 2026-12-30), the live view of an interview, and stepping in (both not built yet).
   - As built, the pages ask the service for new messages every 15 to 60 seconds. Azure Web PubSub waits until Azure hosting is set up.

**The MVP is complete at the end of Phase 5.**

## After the MVP

In no fixed order:
- **MFA for every user** (deferred by the user on 2026-12-26). The code already supports it; turning it on is configuration:
  - Clerk steps 2 and 3 in `docs/setup/clerk.md`: turn on "Require multi-factor authentication" and add the `mfa` session claim.
  - Set `clerk_mfa_claim = "mfa"` in Terraform, so the services enforce it too.
  - It needs a paid Clerk plan in production.
  - **This must be done before any real client data enters the system, even if the MVP is not finished.** The FTC Safeguards Rule requires MFA for anyone who can reach customer information (see `docs/COMPLIANCE.md`).
- **Wider 1040 coverage:** Schedules 1, C, D, E and SE, credits, and itemized deductions, each added with evaluation profiles.
- **Tax software exports:** one vendor at a time, once a partner program or import format is confirmed.
- **Firms:** multiple CPAs, firm admins and firm-level settings.
- **Billing.**
- **Before a wider launch:** penetration test and SOC 2 Type II audit preparation. CPA firms will ask for these.

The first filing season in view is tax year 2026 (returns filed in 2027). The tax engine and the IRS PDF templates are versioned by tax year from day one.

## Phase 1 as built

**Libraries chosen within the approved stack:**
- npm workspaces
- Fastify 5 for the services
- zod 4 for every request and response schema
- `pg` with plain SQL migrations
- `jose` for tokens
- Vitest
- Node 26 running TypeScript directly, with no build step

**Built:**
- **`identity`:** the CPA bootstraps the practice with a one-time code, invites clients by code, and resolves sign-in tokens to accounts.
- **`audit`:** append-only and hash-chained, with chain verification.
- **`case`:**
  - Cases and their status rules. Starting the interview requires a valid consent.
  - Facts with their sources. Corrections supersede old facts and never overwrite them.
  - Identifier-like values are rejected.
- **`vault`:** envelope encryption with Azure Key Vault. Clients cannot reveal values. The CPA and `forms` can, with a reason, and every reveal is audited.
- **`consent`:**
  - Versioned wording and a typed signature.
  - A copy for the client at signing, a one-year default term, and revocation.
  - A new wording version requires a new signature.
  - Wording not approved by counsel is never valid outside development.

**Tooling:**
- Terraform for Azure: private network, Postgres with one database and role per service, Key Vault with an HSM-backed master key and per-secret access, and internal-only Container Apps.
- CI: tests, image builds, Terraform validation and secret scanning.
- Local development scripts and an end-to-end smoke test.

**Not done in Phase 1:**
- Nothing is deployed to Azure. That needs your subscription.
- Clerk has not been set up. Setting it up is a manual step: `docs/setup/clerk.md`.

**Later improvements noted:**
- Move service-to-service tokens to Azure managed identities.
- Add the document storage account in Phase 3.

## Identity provider

**Decided: Clerk** (2026-12-26). It replaces Microsoft Entra External ID: the user's Azure for Students account is on a college tenant that cannot create an External ID tenant, and a personal Microsoft account did not work either. The college tenant itself was ruled out because the school's IT staff would control client accounts and see their sign-ins, and MFA could not be required.

The identity provider handles signing in: accounts, passwords, the MFA second factor, password resets and sessions. CPAgent does not build its own. Setup steps are in `docs/setup/clerk.md`.

Notes from Clerk's docs (checked 2026-12-26; confirm against the live docs when building):

- **Tokens:**
  - Session tokens are RS256 JWTs. The user is `sub`, the issuer is the Clerk Frontend API URL, and `azp` is the origin that requested the token.
  - There is no audience claim by default, so the services check `azp` against an allow-list.
  - The services verify tokens with Clerk's JWT public key, with no network call.
- **MFA:**
  - Authenticator apps (TOTP), SMS and backup codes are available, plus a "Require multi-factor authentication" setting for all users.
  - It is free in development instances and needs a paid plan in production.
  - The services also check an `mfa` session claim mapped to `{{user.two_factor_enabled}}`.
- **Compliance:** Clerk reports SOC 2 Type 2 (the report is available on its Business plan), a DPA, and U.S. hosting with no region choice. It becomes a vendor under the Safeguards Rule; see `docs/COMPLIANCE.md`.
- **Next.js:** Clerk has a first-party Next.js SDK, used by the front ends from Phase 2.

## Open decisions for the user

None right now. Tax software exports and billing are deferred to after the MVP.
