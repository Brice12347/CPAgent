# Setting up Clerk

CPAgent uses Clerk for sign-in. Do these steps once, by hand, in the Clerk Dashboard
(https://dashboard.clerk.com). Clerk's screens change, so follow Clerk's docs for the exact clicks
(https://clerk.com/docs). Confirm each value before using it.

Clerk has two kinds of instance:
- A **development** instance works right away and is free.
- A **production** instance needs a domain you own, and a paid plan if you require MFA.

Start with development. Use made-up data only until the gating items in `docs/COMPLIANCE.md` are met.

## 1. Create the application

Create one Clerk application for CPAgent. The client portal and the CPA dashboard (built in later
phases) both sign in through it.

Sign-in options:
- Turn on **email address with password**.
- Leave social logins off.

## 2. Require MFA for everyone (after the MVP)

Deferred until after the MVP. Do this, and step 3, before any real client data enters the system.

On the **Multi-factor** page:
1. Turn on **Authenticator application (TOTP)**, plus **backup codes**.
2. Turn on SMS codes only if you want them. Authenticator apps are stronger. Consider requiring an
   authenticator app for the CPA account at least.
3. Turn on **Require multi-factor authentication**. New users then set up MFA when they sign up,
   and existing users at their next sign-in.

This is free in a development instance but needs a paid plan in production. Check Clerk's pricing
page.

## 3. Add the MFA claim to session tokens (after the MVP)

The services also check MFA themselves, as a second line of defense. In the session token settings
(**Sessions**, customize session token), add this claim:

```json
{ "mfa": "{{user.two_factor_enabled}}" }
```

Then set `clerk_mfa_claim = "mfa"` in Terraform (it is off by default until then). Every service then
rejects tokens where `mfa` is not `true` (the `AUTH_MFA_CLAIM` setting). If sign-ins fail with `mfa_required`, this
claim is missing.

## 4. Who can sign up

Anyone can create a Clerk account, but a Clerk account alone opens nothing in CPAgent:
- a client needs an invitation from the CPA, and
- the CPA needs the one-time bootstrap code.

To stop strangers from creating Clerk accounts at all, set the sign-up mode to **Restricted** under
Restrictions. If you do, invite each client in Clerk as well as in CPAgent.

## 5. Values for Terraform

From the **API keys** page:

| Terraform variable | From |
|---|---|
| `clerk_issuer` | The Frontend API URL. It is the `iss` of every session token. |
| `clerk_jwt_public_key` | The JWT public key, in PEM format. It is public, not a secret. |
| `clerk_authorized_parties` | The origins (`https://...`) of the client portal and CPA dashboard once they exist |

The publishable key and the secret key are for the front ends (Phase 2 onward):
- The secret key **is** a secret. Never commit it or paste it into chat. It goes into Key Vault.
- The backend services do not need it, because they verify tokens with the public key alone.
