# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

There is no code yet. The tech stack has not been chosen. Do not pick languages, frameworks, AI providers or hosting without asking the user. Add build, test and run commands to this file once they exist.

## What CPAgent is

CPAgent is a website that helps CPAs prepare their clients' tax returns. An AI agent interviews the CPA's client, reads the documents the client uploads and fills out the tax return. The CPA gets the completed return and a detailed summary, and does the professional work from there: review, judgment, sign-off and filing.

## Scope

- Federal individual return only: Form 1040 and its schedules and supporting forms.
- State returns and business returns (1120, 1120-S, 1065, etc.) are out of scope for now. Keep the design open to them, but do not build for them yet.
- CPAgent does not file returns. Filing is the CPA's job.

## Roles

**Client (taxpayer)**
- The only person who talks to the agent.
- Can upload documents (W-2s, 1099s, prior-year returns, etc.) for the agent to read.
- Can stop an interview partway through and come back later without losing progress.

**CPA**
- Has direct contact with the client, separate from the agent.
- Can watch an interview while it is in progress and step in if the client needs help.
- Gets the result of the interview: the filled return and the detailed summary.
- Chooses the output format: a filled IRS PDF, or an export to the CPA's tax software.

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

The system will hold highly sensitive data: Social Security numbers, income and bank details. The requirements have **not been decided yet**, and the user has asked for help working them out. Treat this as an open workstream, and raise it whenever a design choice depends on it. Requirements to research and confirm with a qualified professional before building anything that stores or sends client data:

- **FTC Safeguards Rule (Gramm-Leach-Bliley Act).** Tax preparers are covered. It requires a written information security plan, multi-factor authentication, encryption of customer data and a designated person responsible for security.
- **IRS Publication 4557**, "Safeguarding Taxpayer Data", the IRS's security guidance for tax professionals.
- **IRC Section 7216** and its regulations, which limit how tax return information can be used and disclosed. Find out whether sending client data to an AI provider or other third-party service needs the client's written consent.
- How the AI provider and any document-reading service handle data (retention, training use, where data is stored), and what contracts are needed with them.
- Data retention and deletion policy, access controls between CPA firms and between clients, and audit logging of who viewed or changed a return.

Until these are settled, do not design anything that logs, caches or sends client tax data anywhere it does not strictly need to go.

## Code guidelines

- **No monolithic codebase.** Split the system into separate modules with clear boundaries and interfaces, for example: client interview, document reading, form filling, summary generation, CPA dashboard and exports. Each module should be understandable and changeable on its own. Whether modules become separate services is a decision to make with the user once the stack is chosen.
- **Do not use emojis** anywhere: code, comments, UI text, docs, commit messages or agent output.
