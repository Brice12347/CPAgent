# Test accounts

For local development only, with made-up data. These work against the Clerk development instance and the services running on your own machine.

| | |
|---|---|
| Test client email | `dana+clerk_test@example.com` |
| Name | Dana Tester |
| Verification code | `424242` (Clerk's fixed code for every `+clerk_test` address) |
| Invitation code | `JXgAyHk9OP_0xtaOgGPASvLzBVzgRyLmYr5ZPHarcTY` |

- **To sign in again as Dana:** use the email and the verification code. No invitation is needed.
- **The invitation code has been used** (2026-12-28), and each code works only once. A new test client needs a new code from the CPA account.
- **Dana's 2026 interview is submitted**, so signing in shows the finished screen. To go through the interview again, use a new test client.

Made-up values that pass the checks: SSN `123-45-6789`, routing number `021000021`, any account number of 4 to 17 digits.

## Test CPA

| | |
|---|---|
| Site | http://localhost:3002 |
| Email | `cpa+clerk_test@example.com` |
| Verification code | `424242` |

If a password is asked for, choose "Use another method" and then the email code. Use another browser than the one for the client: in one browser, the second sign-in signs out the first.

## Morgan, the newest test client

Made on 2026-12-30. Joined, with an open 2026 return. Nothing is signed or answered yet, so signing in starts at the consent.

| | |
|---|---|
| Site | http://localhost:3000 |
| Email | `morgan+clerk_test@example.com` |
| Name | Morgan Sample |
| Password | `Morgan-Kite-7482-Harbor` |
| Verification code | `424242` |

## Casey

Made on 2026-12-29. The interview is submitted and waits for the CPA's review.

| | |
|---|---|
| Email | `casey+clerk_test@example.com` |
| Name | Casey Sample |
| Verification code | `424242` |
| Invitation code (used) | `c4wvLYJYvKHmaUYxEQf8qwhNU-edAZftv0vxi-d5VO4` |

For a new client: invite them on the CPA site, let them join, and open a return for them there. Sample forms to upload are in `.dev/sample-forms`; run `node scripts/dev-sample-forms.ts` if they are missing.

`robin+clerk_test@example.com` (Robin Sample) was used for an automatic test of the uploads and the whole interview, which is submitted. Its invitation code is used up.
