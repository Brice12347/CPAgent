# Product

<!-- impeccable:product-schema 1 -->

<!-- Written without an interview, from CLAUDE.md, docs/PLAN.md, docs/DESIGN.md and the user's request of 2026-12-28. Lines marked (inferred) have not been confirmed by the user. -->

## Platform

web

## Users

- **Primary: the client, a U.S. taxpayer invited by their own CPA.** They are often at a table with their W-2 and 1099 forms next to the screen, on a laptop or a phone, copying numbers from paper (inferred). They are not tax experts. Their job is to answer what their CPA needs to know, correctly, without having to understand Form 1040.
- They may stop partway and come back later.
- The CPA is not a user of this portal. The CPA dashboard is a separate app that is not built yet.

## Product Purpose

CPAgent interviews a CPA's client in a chat, records the facts for their federal individual return (Form 1040), and hands them to the CPA. The CPA reviews the work, uses their judgment, signs off and files. Success is a finished interview with every fact traceable to an answer.

## Positioning

A conversation instead of a questionnaire, tied to a real CPA the client already has. It gathers facts only.

## Operating Context

- Invitation only: the client needs a code from their CPA.
- Order of steps: landing, sign-in, join with a code, sign the Section 7216 consent, interview, finished.
- The interview runs in a chat. Identifiers (SSN or ITIN, date of birth, bank numbers) are never typed in the chat. They go into separate secure fields that write to an encrypted vault.

## Capabilities and Constraints

- Covers W-2 wages, interest, dividends and the standard deduction. Anything else is noted for the CPA.
- The client can add a W-2, 1099-INT or 1099-DIV (PDF, PNG or JPEG) and check what was read. Until Azure is set up, only made-up sample files are recognised.
- The agent never gives tax advice, recommends a position, or estimates a refund or an amount owed. Neither may the interface.
- No claims about refunds, certifications or security guarantees.
- The Section 7216 consent wording comes from counsel and is never edited in the interface.
- Next.js, React, Clerk and CSS Modules. Fonts are self-hosted through `next/font`.
- No emojis.

## Brand Commitments

- The name is CPAgent.
- The user pinned a landing page with a sky and moving clouds, in the feeling of the sky hero in their Mobbin collection "CPAgent". Do not copy that site's photographs, logo or wording.
- No AI sparkle icon. The user will design an agent mark.

## Evidence on Hand

- Synthetic demo data in `lib/demo-data.ts`.
- There are no testimonials, customer names, usage numbers or press. Do not invent them.

## Product Principles

1. One question at a time, in plain words.
2. Say plainly what is asked, why, and who sees it.
3. The client's own words are the record. Nothing is guessed.
4. The CPA is the professional. The interface never speaks in their place.

## Accessibility & Inclusion

WCAG AA: visible focus, labelled inputs, 4.5:1 for text, and a still version for people who prefer reduced motion.
