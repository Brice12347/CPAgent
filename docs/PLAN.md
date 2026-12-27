# Tech stack plan

Status: **proposal, not yet approved.** The only fixed decision is Cerebras Inference for the client interview. Everything else is a recommendation for the user to accept or change. Compliance reasons behind the choices are in [COMPLIANCE.md](COMPLIANCE.md).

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
| Authentication | A managed identity provider with required MFA for every user (Microsoft Entra External ID, or Auth0 or WorkOS) | Safeguards Rule MFA requirement. Building our own authentication is a risk we don't need | None needed |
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
| `identity` | Wraps the identity provider. Manages users, firms, roles (client, CPA, firm admin) and MFA enforcement | Firm and user records |
| `consent` | Shows the counsel-approved Section 7216 consent, records the signature and date, gives the client a copy, and blocks the interview until consent exists | Versioned consent texts and signed consents |
| `case` | The tax case for one client and one tax year: status, assigned CPA, and the list of **facts**, each with its source (an answer or a document) | Cases and facts |
| `vault` | Stores SSNs and other identifiers, encrypted at the field level. Hands out placeholders, and reveals real values only to `forms` and to authorized CPAs | Encrypted identifiers |
| `interview` | Runs the agent conversation on Cerebras. Decides what to ask next, records facts through tool calls, and supports pausing and resuming | Conversation transcripts |
| `llm-gateway` | The only path to Cerebras. Removes identifiers, enforces the allowed models, logs metadata without content, and handles retries and timeouts | Nothing persistent |
| `documents` | Upload, malware scanning, file-type checks and storage. Sends files to Document Intelligence and turns the extracted fields into proposed facts with confidence scores. Low-confidence values are flagged | Document metadata and extraction results |
| `tax-engine` | Deterministic federal 1040 rules for each tax year. Turns facts into forms and line values, and records which rule produced each line and which facts it used. Also produces suggestions, but only when every eligibility condition is satisfied by recorded facts | Rules and tables for each tax year (code, not a database) |
| `forms` | Turns the tax engine's output into a filled IRS PDF, or into an export format for a given tax software product | Generated files |
| `summary` | Builds the CPA's detailed summary from structured data: reasoning per line, flagged items, missing documents, open questions and suggestions. A model may write the prose, but every fact in it comes from structured data | Summaries |
| `messaging` | In-app messages between CPA and client, plus the CPA's live view of an interview and the ability to step in | Message threads |
| `audit` | Append-only log of who viewed or changed what | Audit events |

### How an interview works

1. The client signs in with MFA and signs the consent if they have not already.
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

One repository with separately built and deployed services. This is a monorepo, not a monolith: each service has its own data and deploys on its own. If the user wants separate repositories instead, the same module boundaries apply.

## Phases

0. **Compliance groundwork (runs in parallel with Phase 1, and must finish before any real data):**
   - Engage counsel on the questions in COMPLIANCE.md.
   - Get the Cerebras and Azure contract terms in place.
   - Name the Qualified Individual and write the WISP from IRS Publication 5708.
1. **Foundation:**
   - Azure environment through Terraform, U.S. region.
   - `identity` with MFA, `audit`, `case` and `vault`, plus CI.
2. **Interview, minimum version:**
   - `interview` and `llm-gateway` on Cerebras, with the evaluation suite.
   - Scope: a return with W-2 wages, interest and the standard deduction. Pause and resume.
3. **Documents:**
   - `documents` with W-2 and 1099-INT/DIV extraction and confidence flagging.
4. **Output:**
   - `tax-engine` for the Phase 2 scope, `forms` producing filled IRS PDFs, and `summary`.
5. **CPA collaboration:**
   - `messaging`: in-app messages, the live view of an interview, and stepping in.
6. **Wider 1040 coverage:**
   - Schedules 1, B, C, D, E and SE, credits, and itemized deductions, each added with evaluation profiles.
7. **Tax software export:**
   - One vendor at a time, once a partner program or import format is confirmed.
8. **Before launch:**
   - Penetration test and SOC 2 Type II audit preparation.

The first filing season in view is tax year 2026 (returns filed in 2027). The tax engine and the IRS PDF templates are versioned by tax year from day one.

## Open decisions for the user

1. Approve or change the recommended stack: TypeScript, Next.js, Azure.
2. One repository with separate services (recommended), or separate repositories?
3. Which identity provider?
4. Which tax software exports matter most to your CPAs? This sets the order for Phase 7.
5. How will CPA firms be billed and onboarded? This affects `identity` and the data model.
