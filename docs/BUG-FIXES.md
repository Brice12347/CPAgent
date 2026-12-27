# Bug fixes

This file records the bugs we found and how we fixed them. Add new entries at the top of the list.

## 2026-12-26: Phase 2 code review (interview and llm-gateway)

The code-review plugin ran on the Phase 2 backend. Two reviewers checked the change against CLAUDE.md, and two looked for bugs and security problems. All six problems below were checked against the code and confirmed, then fixed.

After the fixes:
- The typecheck is clean.
- All 97 tests pass.
- The end-to-end smoke test passes on a fresh database.

### 1. Dates of birth could reach the AI model

- **Severity:** Compliance. CLAUDE.md says dates of birth never go into an AI model prompt.
- **Where:** `packages/service-kit/src/sensitive.ts`, used by the chat check in `services/interview/src/app.ts` and by the redaction in `services/llm-gateway/src/app.ts`.
- **Problem:** the identifier patterns matched only:
  - SSNs written with dashes or spaces;
  - runs of 9 digits;
  - runs of 10 to 17 digits.

  Nothing matched a date. So a client typing "I was born 03/14/1985" passed the chat check. The message was stored and sent to Cerebras unchanged. Three other forms also got through: dotted SSNs (123.45.6789), account numbers typed in groups (1234 5678 9012), and dates written out (March 14, 1985).
- **Fix:**
  - The SSN pattern now accepts dots as separators.
  - A free-text mode, `{ freeText: true }`, adds two kinds of patterns:
    - numeric dates (03/14/1985, 1985-03-14);
    - dates with month names (March 14, 1985 and 14 March 1985);
    - three or more groups of digits.
  - The gateway redacts with free-text mode. The interview refuses chat messages that match it and tells the client to use the secure field.
  - Free-text mode is not used for facts or audit metadata, which legitimately hold timestamps and ids.
- **Tests:**
  - `packages/service-kit/test/sensitive.test.ts` ("free-text identifiers")
  - `services/llm-gateway/test/gateway.test.ts` ("redacts dates of birth")
  - `services/interview/test/interview.test.ts` ("refuses identifiers and dates of birth")

### 2. A fake placeholder could carry an SSN past the filter

- **Severity:** Security.
- **Where:** `packages/service-kit/src/sensitive.ts` (`redactIdentifiers` and `containsIdentifier`).
- **Problem:**
  - Vault placeholders such as `[SSN:taxpayer]` are left alone on purpose. But the placeholder label may contain digits, so a client could type `[SSN:a123456789]`.
  - It matched the placeholder shape, was skipped by both the chat check and the gateway, and the nine digits reached the model.
- **Fix:** a placeholder is trusted only if it contains no identifier itself (`isSafePlaceholder`). Anything else is checked and redacted like ordinary text.
- **Tests:** `packages/service-kit/test/sensitive.test.ts` and the chat test in `services/interview/test/interview.test.ts`.

### 3. Facts could be credited to the wrong client message

- **Severity:** Compliance. CLAUDE.md says every value must trace to a specific client answer.
- **Where:** `services/interview/src/agent.ts` (`record_fact`) and `services/interview/src/store.ts`.
- **Problem:**
  - Every fact was credited to the newest message with the role `user`. That included hidden system events, such as "(The client saved ssn:taxpayer in the secure field.)", which the client never wrote.
  - A value from an earlier answer was credited to whatever the client said last, even "yes".
  - Nothing checked that the client had stated the value at all, so a value the model invented would still be recorded.
- **Fix:**
  - `store.clientMessages` returns only messages the client actually typed. Hidden events are excluded.
  - For amounts, names, EINs and ZIP codes, the value must appear in one of those messages, and the fact cites the newest message that contains it.
  - Yes or no answers, choices, counts and states cite the client's newest message, since the client can phrase them in many ways.
  - A value the client never stated is refused, and the agent is told to ask.
- **Test:** `services/interview/test/interview.test.ts` ("traces a fact to the client message that states it, never to a hidden event").

### 4. Some interview reads and writes were not audited

- **Severity:** Compliance. CLAUDE.md requires that every user read and every write is recorded, and that a failed audit rolls the write back.
- **Where:** `services/interview/src/app.ts` and `services/interview/src/agent.ts`.
- **Problem:**
  - When a CPA read the interview notes (`GET /cases/:caseId/interview/notes`), nothing was audited.
  - Client reads of the transcript were not audited, and neither was resuming through `/start`.
  - Messages, notes and secure-field requests were saved one at a time with no transaction. A single audit event was sent at the end of the turn, so a failure partway left saved rows with no audit record.
- **Fix:**
  - Each write now goes through `AuditedWrite`, which runs the write and its audit event in one transaction: if the audit fails, the write is rolled back.
  - The new events are `interview.message_added`, `interview.note_added` and `interview.identifier_requested`.
  - Reads record `interview.viewed` (for clients and CPAs, including resume) and `interview.notes_viewed`.
- **Tests:** `services/interview/test/interview.test.ts` ("audits every write and every read" and "rolls back a message when its audit fails").

### 5. The turn lock could freeze the interview service

- **Severity:** Availability.
- **Where:** `services/interview/src/store.ts` (`tryLock`).
- **Problem:**
  - Each turn took a Postgres advisory lock on a pooled connection and held that connection for the whole turn, which can last minutes while the model answers. The turn's other queries needed a second connection.
  - The pool has 10 connections. If 10 clients sent a message at the same time, all 10 were held by locks and every query waited forever. The service hung until it was restarted.
- **Fix:**
  - Migration `services/interview/migrations/002_turn_leases.sql` adds a lease table, `interview_turn_leases`. A turn takes the lease with a single short query and gives it back when the turn ends, so no connection is held in between.
  - A lease expires after 20 minutes, so a crashed turn cannot lock a case forever.
- **Test:** `services/interview/test/interview.test.ts` ("allows one turn per case at a time").

### 6. One failed step could break an interview for good

- **Severity:** Reliability.
- **Where:** `services/interview/src/agent.ts` (`runAgent` and `toLlmMessages`) and `services/interview/src/store.ts` (`history`).
- **Problem:** Cerebras, like other OpenAI-style APIs, expects every tool call in the transcript to be followed by its result. Two things could break that pairing, and once broken, every later model call would fail:
  - If a tool threw an error, for example a timeout from the case service, the agent's tool call was saved with no result.
  - The transcript sent to the model is limited to the newest 300 rows. The cut could fall between a tool call and its result.
- **Fix:**
  - Each tool runs inside its own error handler. A failure is saved as an error result that the agent can see and react to.
  - `toLlmMessages` repairs the transcript before every model call:
    - it starts at a client message;
    - it drops results that have no matching call;
    - it adds an error result for any call that has none.
- **Tests:** `services/interview/test/interview.test.ts` ("keeps the transcript consistent when a tool fails" and "toLlmMessages").

### Known gap, not fixed

- **Problem:** bank account numbers of 8 digits or fewer, typed as one run of digits, cannot be told apart from dollar amounts, so the filter does not catch them.
- **Why it is not fixed:** blocking every number that long would also block ordinary answers such as wages.
- **What limits the risk:** the agent's instructions tell it to stop a client who starts typing an identifier and send them to the secure field.
- **To revisit:** before any real client data is used.

### Test mistakes found while fixing (not product bugs)

- A test used the id `00000000-0000-4000-8000-000000000001` as an example of safe audit metadata. Its last group is 12 plain digits, which the existing account-number pattern has always matched. Real UUIDs almost always contain letters. The test now uses a realistic UUID.
- The first version of the tool-failure test made the failure happen at the start of the turn instead of inside the tool, so it tested the wrong thing. It now fails the second fact lookup, which happens inside `record_fact`.

## Phase 1 build (before 2026-12-26)

These were found and fixed while building Phase 1:

- **Development services were reachable from the local network.** They listened on `0.0.0.0`, which exposed them to other machines on the same network. `scripts/dev-setup.ts` now writes `HOST=127.0.0.1` to every service's `.env`.
- **The Key Vault key id was always empty.** `azureKeyWrapper` in `services/vault/src/crypto.ts` read `keyId`, but the Azure SDK property is `keyID`.
- **Invitation acceptance results did not type-check.** `acceptInvitation` in `services/identity/src/store.ts` returned a union that TypeScript could not narrow. It now returns `{ ok: false, error }` or `{ ok: true, ... }`.
- **The case service imported a path that does not exist.** It imported `@cpagent/contracts/case`. It now imports `cases` from `@cpagent/contracts`.
