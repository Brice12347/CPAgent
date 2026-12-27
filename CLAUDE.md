# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

There is no code yet. Add build, test and run commands to this file once they exist.

- `docs/PLAN.md` holds the tech stack, the modules, the MVP scope and the phases.
- `docs/COMPLIANCE.md` holds the compliance research and the open questions for counsel.
- **Decided:**
  - The stack in `docs/PLAN.md` is approved: TypeScript, Next.js, Azure (U.S. regions), PostgreSQL.
  - One repository with separate services.
  - The client interview uses Cerebras Inference.
  - Sign-in uses Microsoft Entra External ID, with MFA required for every user.
- Do not add other languages, frameworks, AI providers or hosting without asking the user.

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
- Build to the full FTC Safeguards Rule: encryption in transit and at rest, MFA for every user (clients and CPAs), need-to-know access (each client sees only their own case), and audit logging of user activity.
- Logs, error reports and analytics must not contain client tax data.
- No client interview starts until a signed Section 7216 consent is recorded. The consent wording comes from counsel.

## Code guidelines

- **No monolithic codebase.** One repository, separate services: each service owns its data and deploys on its own, and services talk only through the interfaces in `packages/contracts`, never through each other's tables. The service list is in `docs/PLAN.md`.
- **Do not use emojis** anywhere: code, comments, UI text, docs, commit messages or agent output.
