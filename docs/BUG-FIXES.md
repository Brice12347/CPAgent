# Bug fixes

This file records the bugs we found and how we fixed them. Add new entries at the top of the list.

## 2026-12-27: First live runs on Cerebras, and the second code review

The evaluation suite (`packages/eval`) ran the interview against Cerebras for the first time, using synthetic profiles. These runs found the first two bugs below. The code-review plugin then reviewed everything since commit `4d9650a`:
- Both CLAUDE.md reviewers found no violations.
- Both bug reviewers flagged the same empty-reply problem, entry 3.
- One bug reviewer also found the reasoning size mismatch, entry 4.

Both were checked against the code and fixed.

After the fixes:
- The typecheck is clean.
- All 115 tests pass.

### 1. The agent showed the client garbled messages

- **Severity:** Product quality and safety. The client could see the model's internal reasoning.
- **Where:** `services/interview/src/agent.ts`, `services/llm-gateway/src/provider.ts`.
- **Problem:** in a full synthetic interview with `gpt-oss-120b`, many agent messages contained:
  - runs of "… … …";
  - tool-call text such as `request_secure_identifier({...})`;
  - the model's own reasoning ("We need to call finish_interview now");
  - several replies glued together.

  In a later diagnostic run, 23 of 42 model replies were garbled, even though each prompt was only 2,000 to 3,000 tokens long.
- **Cause, as far as known:**
  - Cerebras returns `gpt-oss` reasoning in a separate `reasoning` field, and the interview threw it away.
  - The model expects its reasoning back while it works through tool calls in the same turn. Without it, the reasoning leaks into the reply.
  - The long instructions, which listed every fact in the catalog, made it worse.
- **Fix:**
  - The reasoning from tool-call steps is now saved (migration `003_reasoning.sql`) and passed back only within the current client turn. It goes through the gateway's identifier redaction in both directions and is never shown to the client.
  - The instructions were rewritten to be much shorter.
  - A new check, `services/interview/src/quality.ts`, catches leaked reasoning, tool syntax, runs of ellipses, hidden characters and glued sentences:
    - A garbled reply is never shown.
    - If it came with tool calls, the text is dropped and the calls still run.
    - Otherwise the model is asked again up to twice, then the client gets a short apology asking them to repeat their answer.
  - Model temperature and reasoning effort are now settings: `CEREBRAS_TEMPERATURE` and `CEREBRAS_REASONING_EFFORT`.
- **Status:** the first fixes kept garbled replies away from the client, but the model kept producing them. The cause was later reproduced and fixed: see the update below.
- **Tests:**
  - `services/interview/test/quality.test.ts`
  - `services/interview/test/interview.test.ts` ("never shows the client a garbled reply", "passes reasoning back within the turn only")
  - the `garbled` check in `packages/eval/src/score.ts`

#### Update: cause reproduced and fixed

- **How it was reproduced:**
  - The evaluation harness now saves the exact request behind every garbled or empty reply.
  - `npm run replay` replays a saved request several times and counts the failures.
- **What the replays showed:**
  - Every failure came from the step right after tool results came back.
  - When tools were offered on that step, the model wrote its next tool call into the reply as text, usually the call that opened the next secure field.
  - Two requests that had failed repeatedly in the run failed 9 times in 10 replays with tools offered, and 1 time in 10 without.
- **The fix:**
  - **A reply step without tools.** After the agent's tool calls succeed, its next call offers no tools, so it can only write the reply. If a call failed, the tools are offered again so the agent can put it right.
  - **Secure fields from the checklist.** The client's screen now shows a secure field for every identifier the checklist still needs.
    - The model no longer opens secure fields with a tool. That also removes a related bug: the agent told the client to use a secure field that had never been opened.
    - The `request_secure_identifier` tool is removed. Migration `004_drop_identifier_requests.sql` drops the table it used.
- **Tests:** `services/interview/test/interview.test.ts`:
  - "offers no tools on the reply step after successful tool calls"
  - "shows a secure field for each identifier still needed"

### 2. The agent tried to record facts before the client had said anything

- **Severity:** Compliance. CLAUDE.md says the agent must never invent a value.
- **Where:** `services/interview/src/agent.ts`.
- **Problem:** on the opening turn, the model called `record_fact` with `filing.status = single` three times before greeting the client. The guard from the 2026-12-26 fixes refused every attempt, so nothing wrong was recorded. Each attempt still cost a model call.
- **Fix:** until the client has sent a message, the model is given no tools at all.
- **Test:** `services/interview/test/interview.test.ts` ("starts with a greeting").

### 3. An empty model reply was saved and sent back to the model

- **Severity:** Reliability.
- **Where:** `services/interview/src/agent.ts` (`runAgent`).
- **Problem:**
  - When the model returned no text and no tool calls, for example only reasoning, the empty reply was saved and the loop asked again.
  - The next request therefore ended with an empty assistant message that had no tool calls. OpenAI-style APIs often reject that, which would fail the client's turn. If accepted, it told the model it had already replied.
  - Each retry saved another empty row.
- **Fix:** an empty reply with no tool calls is not saved. The model is simply asked again, as for a garbled reply.
- **Test:** `services/interview/test/interview.test.ts` ("asks again after an empty reply without saving it").

### 4. Long reasoning could break the next model call

- **Severity:** Reliability.
- **Where:** `packages/contracts/src/llm.ts` and `services/interview/src/agent.ts`.
- **Problem:**
  - The gateway accepts at most 50,000 characters of reasoning in a request, but it returned reasoning of any length, and the interview saved it whole.
  - A tool-call step with longer reasoning, which is more likely with a high reasoning effort, would be saved without trouble. Then the gateway rejected the next request, and the client's turn failed.
- **Fix:** a shared limit, `MAX_REASONING` in `packages/contracts/src/llm.ts`. The interview cuts reasoning to that length before saving it.
- **Test:** `services/interview/test/interview.test.ts` ("keeps long reasoning within the limit").

### 5. The turn that supplied the last fact could not finish the interview

- **Severity:** Correctness. It was found by the code-review plugin in the fix above.
- **Where:** `services/interview/src/agent.ts`.
- **Problem:**
  - When the client's answer supplied the last missing fact, the agent recorded it. The following reply step had no tools, so the agent could not call `finish_interview`.
  - It either told the client the interview was over without submitting the case, or wrote the tool name into its reply and had the reply withheld as garbled.
  - Secure fields are now shown from the start, so the last item is often a fact, which made this likely.
- **How it was reproduced:** a failing test, written before the fix. The case stayed "interviewing" after the last answer.
- **Fix:**
  - The checklist decides when the interview is done, not the model. After the agent's reply, the service checks the checklist. When every fact is recorded and every identifier saved, it submits the case.
  - The `finish_interview` tool is removed, so there is only one way to finish. The instructions tell the agent to write a closing message once everything is collected.
- **Follow-up from the next review:**
  - When the agent ran out of model calls in a turn, its last-resort reply skipped the checklist check, left the case open and asked the client to "say that again".
  - The test was extended to reproduce it first.
  - That path now checks the checklist too. When the checklist is complete, the agent closes with a thank-you instead.
- **Test:** `services/interview/test/interview.test.ts` ("finishes when the last answer completes the checklist").

### 6. A model call could sleep for most of an hour after the hourly rate limit

- **Severity:** Reliability. In production, a client's turn would have hung, not just a test run.
- **Where:** `services/llm-gateway/src/provider.ts`; the evaluation's own Cerebras calls in `packages/eval/src/cerebras.ts`.
- **Problem:**
  - Evaluation runs stopped making progress three times, for over half an hour, with no network connection open.
  - The Cerebras client sleeps for whatever the server's `retry-after` header says, with no upper limit, and it retried up to 6 times.
- **How it was reproduced:**
  - A first theory, the per-minute limit, did not hold. A deliberate burst of requests got only a 60-second wait.
  - A watchdog, `packages/eval/src/watchdog.ts`, was added to print what a stalled run waits on.
  - The next run started with the hourly allowance almost used up and stalled again. The watchdog showed one pending model call, a single timer and no open socket, for 38 minutes. That pointed to the client's retry sleep.
  - Three tests in `services/llm-gateway/test/provider.test.ts` were written to fail first. They use a fake Cerebras server that returns a one-hour `retry-after`.
- **Fix:**
  - The client's own retries are turned off. `withCerebrasRetry` retries rate limits, server errors and dropped connections itself, with waits it controls.
  - A rate-limit wait longer than 60 seconds fails at once with `RateLimitedError`, which the gateway returns as `503 model_rate_limited`.
  - The evaluation chooses to sit out waits of up to 65 minutes, since its runs are unattended, and it prints each wait.
  - With a fake server in tests, the client's warm-up request is turned off. Before that, it had sent a real request to Cerebras during a test.
- **Tests:** `services/llm-gateway/test/provider.test.ts`.

### 7. The reply step wrote leftover tool calls as text

- **Severity:** Product quality. Replies were withheld and the client saw fallbacks.
- **Where:** `services/interview/src/agent.ts` (`runAgent`) and `services/interview/src/quality.ts`.
- **Problem:**
  - The run after the reply-step fix (entry 1) passed and used about 38% fewer agent tokens than the run before it.
  - But 22 of its 76 model replies were withheld, and all 22 came from the reply step, which offers no tools.
  - The client had given several facts in one answer. The model recorded only some of them in the action step, then wrote the rest as JSON in the reply.
- **How it was reproduced:** `npm run replay` on two saved requests.
  - Without tools, as in the run, they failed 10 out of 10 times.
  - With tools offered (`--with-tools`), the model made proper `record_fact` calls 10 out of 10 times.
- **Fix:**
  - If a reply step answers with tool calls written as text (`triesToCallTools`), the agent goes back to an action step with its tools, records the rest, and is then asked for the reply again.
  - The step limit still bounds the loop.
- **Tests:**
  - `services/interview/test/interview.test.ts` ("goes back to an action step when a reply step tries to call tools in its text"), written to fail first;
  - `services/interview/test/quality.test.ts` ("triesToCallTools").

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
