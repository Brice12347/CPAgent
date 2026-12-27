# Setting up Microsoft Entra External ID

CPAgent uses an Entra External ID **external tenant** for sign-in. These steps are done once, by
hand, in the Microsoft Entra admin center. Microsoft's screens change often, so follow the linked
Microsoft docs for the exact clicks. Confirm each value against your tenant before using it.

Docs: https://learn.microsoft.com/en-us/entra/external-id/customers/

## 1. Create the external tenant

Create an external tenant in a U.S. location. Note its **tenant id** (a GUID) and its subdomain.

## 2. Register the API

Register one application for the CPAgent API (the backend services):

- Under "Expose an API", set an Application ID URI. This value, or the app's client id, is
  `AUTH_AUDIENCE` / `entra_audience`.
- In the app manifest, set `requestedAccessTokenVersion` (shown in some views as
  `accessTokenAcceptedVersion`) to `2`. With version 1, tokens carry a different issuer and the
  services will reject them.
- Add a scope, for example `access_as_user`, for the front ends to request.

The client portal and CPA dashboard are registered as separate applications when they are built
(Phase 2 onward). They request the scope above.

## 3. Sign-in method

Create a sign-up and sign-in user flow that uses **Email with password**. Do not use "Email
one-time passcode" as the first factor: an emailed code then cannot also be the second factor.

Self-service sign-up only creates an Entra account. A person gets into CPAgent only by accepting an
invitation from the CPA (or, for the CPA, with the one-time bootstrap code).

## 4. Require MFA for everyone

1. Under authentication methods, enable **Email OTP**. SMS is a paid add-on; consider requiring it
   for the CPA account (see docs/PLAN.md).
2. Create a Conditional Access policy that requires multifactor authentication for **all users**
   and all apps.
3. Test in a private browser window: sign-in must ask for a second factor.

Once you can sign in, inspect an access token. If it carries an `amr` claim containing `mfa`,
set `AUTH_REQUIRE_MFA_CLAIM=true` so the services also check it. If it does not, the Conditional
Access policy is the only enforcement point, so keep it locked down.

## 5. Values for Terraform

Read them from the tenant's OpenID configuration:
`https://<tenant-subdomain>.ciamlogin.com/<tenant-id>/v2.0/.well-known/openid-configuration`

| Terraform variable | From |
|---|---|
| `entra_issuer` | `issuer` |
| `entra_jwks_uri` | `jwks_uri` |
| `entra_audience` | Step 2 |
