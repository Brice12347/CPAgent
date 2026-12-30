# Compliance research

Research date: 2026-12-26. This is research to guide the design. It is not legal advice. Every conclusion below must be confirmed by an attorney who works with tax preparers and data privacy before CPAgent handles real client data.

## Summary

Five rules shape the architecture:

1. **Build to the full FTC Safeguards Rule from the start.** CPA firms are covered by it, and they must hold their software vendors to it by contract. Without a SOC 2 Type II report and a written security program, CPAgent will not get past firms' vendor reviews.
2. **Keep all client data in the United States.** Under the IRC Section 7216 rules, a taxpayer's SSN cannot be sent to a preparer outside the U.S., even with the taxpayer's consent.
3. **Never send SSNs or full account numbers to an AI model.** Hold them in a separate vault and give the model placeholders. This shrinks the damage from any vendor problem, and it helps with the open question of whether Cerebras processes data outside the U.S.
4. **Get a signed Section 7216 consent from every client before the interview starts.** Counsel may decide that a narrower consent, or none, is needed. Building the consent flow now costs little, and finding out later that it was needed would be expensive.
5. **Do not send real client data to Cerebras until its contract terms are confirmed.** That means a data processing agreement, a SOC 2 report, no retention and no training on our data, U.S.-only processing, and written acknowledgment of the Section 7216 and 6713 notice. Its public pages do not confirm these today.

## 1. FTC Safeguards Rule (16 CFR Part 314)

**Who it covers:** tax preparers count as "financial institutions" under the Gramm-Leach-Bliley Act, so every CPA firm using CPAgent is covered. Section 314.4(f) requires each firm to:

- choose service providers "capable of maintaining appropriate safeguards",
- require those safeguards by contract, and
- periodically reassess its providers.

CPAgent is one of those providers. In practice, firms will ask for our security documents, our SOC 2 report and contract terms that pass these requirements on to us.

**What Section 314.4 requires.** We should meet all of it ourselves.

| Requirement | Cite | What it means for CPAgent |
|---|---|---|
| Qualified Individual | (a) | One named person is responsible for the security program. |
| Written risk assessment | (b) | Written, and repeated periodically. |
| Access controls, need-to-know | (c)(1) | CPAs see only their own firm's clients. Clients see only their own case. Access is reviewed periodically. |
| Inventory of data and systems | (c)(2) | Know where every copy of client data lives, including at vendors. |
| Encryption | (c)(3) | "Protect by encryption all customer information held or transmitted by you both in transit over external networks and at rest." |
| Secure development | (c)(4) | Secure coding practices, dependency review, and review of third-party code. |
| Multi-factor authentication | (c)(5) | "Implement multi-factor authentication for any individual accessing any information system." We should require it for clients as well as CPAs. |
| Disposal | (c)(6) | Delete customer information no later than two years after it was last used, unless there is a legal or business need to keep it. The retention policy is reviewed periodically. |
| Change management | (c)(7) | Reviewed, logged deployments. |
| Monitoring and logging of user activity | (c)(8) | Log who viewed or changed what, including CPAs watching interviews. |
| Testing | (d) | Continuous monitoring, or a yearly penetration test plus vulnerability scans at least every six months. |
| Training | (e) | Security training for staff. |
| Service provider oversight | (f) | Applies to our vendors: Cerebras, the cloud provider, the document reader and the auth provider. |
| Incident response plan | (h) | Written plan. |
| Yearly written report | (i) | From the Qualified Individual to leadership. |
| FTC notification | (j) | If at least 500 consumers' unencrypted information is acquired without authorization, notify the FTC within 30 days of discovery. |

**Small-business exemption (314.6):** businesses with fewer than 5,000 consumers are exempt from (b)(1), (d)(2), (h) and (i). Encryption, MFA, logging, disposal and vendor oversight still apply. During the MVP, CPAgent serves one CPA with far fewer than 5,000 clients, so the exemption may apply for now. Build to the full rule anyway: once firms join, client counts will pass 5,000 quickly, and firms' vendor reviews will expect the full rule.

**Caveat:** an IRS page notes that the FTC has proposed changes to the rule. Check the current text on eCFR before relying on any detail.

## 2. IRC Section 7216 (use and disclosure of tax return information)

Section 7216 makes it a crime for a tax return preparer to use or disclose tax return information except as the regulations allow or with the taxpayer's written consent. Section 6713 adds civil penalties.

**CPAgent is probably a "tax return preparer" under this rule.** Under Treas. Reg. 301.7216-2(d)(2), a preparer may disclose information without consent to a contractor working on "the programming, maintenance, repair, testing, or procurement of equipment or software used for purposes of tax return preparation." Two conditions apply:

- The disclosure is limited to what the contracted work needs.
- The contractor gets **written notice of Sections 6713 and 7216**. In Example 2 of the regulation, a disclosure is impermissible because this notice was missing.

Such contractors are then treated as preparers themselves. So CPAgent, and every vendor that touches client data through us, should get the written notice and should handle the data as a preparer would.

**Open question: is the agent's work a "substantive determination"?** The regulations define one as work that "involves an analysis, interpretation, or application of the law." Disclosure to another preparer so that it can make substantive determinations requires the taxpayer's consent. Choosing which forms apply and filling in lines arguably applies the law. If it does, consent is required. **Counsel must answer this question.**

**Location rules:**

- Disclosure to anyone outside the U.S. requires consent (301.7216-2(c), 301.7216-3(a)(3)(i)(D)).
- For Form 1040 returns, a U.S. preparer **may not even obtain consent** to disclose the taxpayer's SSN to a preparer outside the U.S., and must mask the SSN first (301.7216-3(b)(4)). The only exception requires safeguards the IRS has defined in guidance.
- Design rule: all storage and processing stay in the U.S., and SSNs never go to any vendor that cannot guarantee U.S.-only processing.

**What a valid consent needs (301.7216-3):**

- The names of the preparer and the taxpayer, the purpose, the recipients, and the information to be disclosed or used. The taxpayer signs and dates it, and the consent is given before any disclosure. It cannot be backdated.
- It must be "knowing and voluntary." Making services conditional on consent makes it involuntary, with one exception: disclosure to another preparer who helps prepare the return (301.7216-3(a)(2)). Counsel should say whether that exception covers CPAgent.
- If the consent states no duration, it lasts one year from signing.
- The taxpayer gets a copy at signing, or can save or print it then.
- Disclosures and uses need separate consent documents.
- Form 1040 consents have extra format requirements published in IRS guidance. This is believed to be Rev. Proc. 2013-14, which sets mandatory wording. **Not yet verified.**

**Design implications:**

- Build a consent module that records signed, dated, versioned consents. It shows the client the exact text, gives them a copy, and blocks the interview until consent is recorded.
- Its wording is written by counsel, not by us.
- Each CPA firm is named as the preparer. The list of recipients must match our real vendor list. When the vendor list changes, the consent text changes with it.

## 3. AICPA Code of Professional Conduct

This binds the CPAs, not CPAgent. It still affects what firms will need from us.

- **ET 1.700.040** (confidential client information and third-party service providers): before sharing confidential client information with a service provider, the CPA should get the client's consent or have a confidentiality agreement with the provider. CPAgent should offer a confidentiality agreement to every firm and require the same of our vendors.
- **ET 1.150.040** reportedly requires the CPA to tell the client, preferably in writing, that a third-party service provider may be used. The only source found was secondary, so **verify** this. The consent and onboarding screens can carry this disclosure for the firm.

## 4. IRS guidance

- **Publication 4557, "Safeguarding Taxpayer Data":** the IRS's security guide for tax professionals, built around the Safeguards Rule.
- **Publication 5708:** the IRS template for a written information security plan (WISP). Use it to write CPAgent's own WISP.
- Only an archived 2015 copy of Publication 4557 turned up in research. Read the current version on irs.gov before writing the WISP.
- CPAgent does not e-file, so the e-file provider rules in Publication 1345 do not apply directly. They would apply if filing were ever added.
- Preparers generally must keep a copy or list of the returns they prepare for three years (IRC 6107). This duty belongs to the CPA firms, but CPAgent's retention policy should let firms meet it, for example through export and a firm-set retention period. Confirm this with counsel.

## 5. Vendor findings

### Cerebras Inference (required for the client interview)

Sources: the Cerebras privacy policy (effective 2024-08-27) and the inference docs. Cerebras's Trust Center page would not load for automated reading.

- **Retention.** The privacy policy says: "We do not retain inputs and outputs associated with our training, inference and chatbot Services." It also says logs are deleted "when they are no longer necessary", with no time period given.
  - The policy says it does not cover data Cerebras processes on behalf of customers. Our data falls under customer terms, which could not be read.
- **Training use:** no public statement was found on whether API inputs are used for training.
- **Location.** The policy says data "may be stored and processed in the United States and other countries outside the United States," "except as otherwise agreed to in a separate agreement with you." **This conflicts with the Section 7216 location rules unless a contract guarantees U.S.-only processing.**
- **Certifications and DPA:** third-party sites report SOC 2 and a DPA available through the Trust Center. Neither could be confirmed from Cerebras directly.
- **Dedicated Inference:** an enterprise offering with reserved capacity, available through sales. This is the natural path to a contract with the terms above.

**Gating items before any real client data goes to Cerebras:**

1. Signed DPA with no retention and no training on our data.
2. Contractual commitment to U.S.-only processing.
3. A current SOC 2 Type II report.
4. Written acknowledgment of our Section 7216 and 6713 notice.

Until then, use synthetic data only.

### Clerk (sign-in)

Clerk holds every user's name, email address, phone number (if SMS is used) and sign-in history. It never receives tax data or identifiers. Still, the fact that someone is a client of a tax preparer is itself customer information, so Clerk is a service provider under Safeguards Rule 314.4(f).

Sources: Clerk's security page and DPA, as summarized by search on 2026-12-26. These are self-reported and not yet read in full.

- **SOC 2:** Clerk reports SOC 2 Type 2 since 2022. The report is available on its Business plan and above, on request.
- **Data location:** U.S.-hosted, with no region choice. That fits the U.S.-only rule.
- **DPA:** one is published.

**Before real clients sign in:**
1. Read and accept the DPA.
2. Get the SOC 2 report, which may need the Business plan.
3. Give Clerk the written Section 7216 and 6713 notice, if counsel says it applies to a sign-in provider.

### Document reading

- Azure AI Document Intelligence has prebuilt models for U.S. tax documents: W-2, the 1098 variants, the 1099 variants and the 1040 with its schedules.
- Cerebras image input is in public preview, accepts PNG and JPEG only (no PDF), and would put SSNs from W-2s in front of the model. It should not be used to read tax documents.
- Whichever service reads documents must meet the same gating items as Cerebras.

### Tax software export

- No official public import API was found for Lacerte, ProConnect, UltraTax CS or Drake.
- Intuit offers "Tax Import" for W-2, 1098 and 1099 data from financial institutions, plus e-organizers. Thomson Reuters offers imports from third-party accounting apps.
- Exporting into tax software probably means either a partner program with each vendor or a file format each product already accepts. This needs direct conversations with each vendor.

## 6. Other items to cover with counsel

- State data breach notification laws. Every state has one, and the requirements vary. State privacy laws also apply.
- Reporting data theft to the IRS (through its Stakeholder Liaison program) and to state tax agencies. Firms will expect CPAgent's incident response plan to support this.
- Wording that makes clear to clients that the agent gathers facts and does not give tax advice.
- Whether CPAgent's terms make it a service provider to the firm only, or also have a direct relationship with the taxpayer.
- Cyber liability insurance.

## Questions for counsel

1. Is CPAgent a "tax return preparer" under 301.7216-1? Is the agent's form selection and line filling a "substantive determination"?
2. Is client consent required for CPAgent and its vendors, given the 301.7216-2(d) contractor rules? If yes, can the firm make its services conditional on it under 301.7216-3(a)(2)?
3. What is the exact Form 1040-series consent wording required (Rev. Proc. 2013-14 or its successor)?
4. What contract terms are needed with CPA firms (service agreement, confidentiality agreement, Safeguards Rule terms) and with each vendor?
5. What retention and deletion policy satisfies the Safeguards Rule's two-year disposal rule and the firms' own retention duties?
6. Is a typed-name electronic signature (with the date, IP address and the exact text version recorded) enough for a Section 7216 consent?
7. For a married-filing-jointly return, must each spouse sign their own consent?
8. May the CPA and the client write to each other in CPAgent before the client has signed the Section 7216 consent? Today they can, so that a client can ask about the consent itself. The messages go to no outside vendor and no AI model, but CPAgent stores them.

## Sources

- 16 CFR 314.4: https://www.law.cornell.edu/cfr/text/16/314.4
- 16 CFR 314.6: https://www.law.cornell.edu/cfr/text/16/314.6
- FTC, "FTC Safeguards Rule: What Your Business Needs to Know": https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know
- 26 CFR 301.7216-2: https://www.law.cornell.edu/cfr/text/26/301.7216-2
- 26 CFR 301.7216-3: https://www.law.cornell.edu/cfr/text/26/301.7216-3
- IRS, Protect Your Clients (Publication 4557 and WISP resources): https://www.irs.gov/protectyourclients
- IRS, Tax Security 2.0 checklist: https://www.irs.gov/node/70076
- Journal of Accountancy, AICPA confidentiality rule: https://www.journalofaccountancy.com/issues/2015/mar/aicpa-confidentiality-rule.html
- Cerebras privacy policy: https://www.cerebras.ai/privacy-policy
- Cerebras inference docs: https://inference-docs.cerebras.ai
- Azure Document Intelligence, U.S. tax document models: https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/concept-tax-document
- Intuit Lacerte Tax Import: https://accountants.intuit.com/lacerte/integrations/tax-import/
- UltraTax CS third-party import: https://www.thomsonreuters.com/en-us/help/ultratax-cs/integration/integrate-with-3rd-party/import-data-third-party-accounting-apps.html
