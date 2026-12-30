# Questions for the CPA

Questions for the CPA we are building CPAgent for. Each one says what the product does today, so an answer can be as short as "keep it".

Started 2026-12-29. Add new questions under the right heading, and move answered ones to the end with the answer and the date.

**Background, in short:** the client answers questions in a chat and uploads tax forms. CPAgent records the answers with their source, flags what is unclear, and prepares the information for you. It gives no tax advice, and you review, decide, sign and file. The first version covers a federal Form 1040 with W-2 wages, interest, dividends and the standard deduction.

## Most urgent

Questions 1, 5, 14 and 15 decide what we build next or must be settled before any real client uses CPAgent.

## Tax forms the client uploads

**1. Which W-2 box 12 codes need no mention?** On hold for now, at our side: nothing changes until you answer. The full list is [at the end of this section](#w-2-box-12-codes).
- Today: codes C, D, E, F, G, S, AA, BB, DD and EE are not mentioned to you. Every other code is listed as "on the form, not read".

**2. Are these other W-2 boxes safe to leave out too?**
- Today: social security and Medicare wages and tax (boxes 3 to 6), the state and local boxes (15 to 20) and the retirement plan mark in box 13 are not mentioned. Tips, dependent care, nonqualified plans, statutory employee, third-party sick pay and box 14 are listed for you.

**3. When should an unclear reading be flagged?**
- Today: a value is marked as unsure when the reader is less than 90% certain. The client can still accept it, and the mark stays for you.
- In a first test with Microsoft's reader on three clean, typed, made-up forms, every value was right, but it was only 80% to 93% certain. At 90%, six of the nine values would have been marked. A lower limit, for example 75%, means fewer marks and a higher chance that a misreading goes unmarked. We would like to choose it with you, after trying scans and photos.

**4. Two identical W-2s in one file: one form or two?** Employers often print copies B, C and 2 on one page.
- Today: they count as one form only if every box is the same, and you see a note that copies were merged. If anything differs, the client is asked.

**5. Who confirms the values from a form, the client or you?**
- Today: either can. The client can until the interview is submitted, and you can until the case is closed. Values nobody has accepted are not used.

**6. What should happen with a corrected W-2 (W-2c) or a form for another year?**
- Today: a corrected form is flagged. A form for another tax year cannot be accepted.

**7. Which forms should we read next?** For example 1099-NEC, 1099-R, SSA-1099, 1099-B, 1099-G, 1098, or last year's return.
- Today: only W-2, 1099-INT and 1099-DIV are read. Other forms are listed for you by name.

**8. Do you need boxes of the 1099-INT and 1099-DIV we do not read yet?** For example U.S. savings bond interest, tax-exempt interest, capital gain distributions or foreign tax paid.
- Today: we read interest (box 1) and ordinary and qualified dividends (boxes 1a and 1b). Other filled boxes are listed for you.

### W-2 box 12 codes

From the IRS General Instructions for Forms W-2 and W-3 (2026). Please mark each one "mention" or "leave out".

| Code | Meaning | Today | Your answer |
|---|---|---|---|
| A | Uncollected social security or RRTA tax on tips | Mentioned | |
| B | Uncollected Medicare tax on tips | Mentioned | |
| C | Taxable cost of group-term life insurance over $50,000 | Left out | |
| D | Deferrals to a 401(k) plan | Left out | |
| E | Deferrals to a 403(b) plan | Left out | |
| F | Deferrals to a 408(k)(6) SEP | Left out | |
| G | Deferrals and employer contributions to a 457(b) plan | Left out | |
| H | Deferrals to a 501(c)(18)(D) plan | Mentioned | |
| J | Nontaxable sick pay | Mentioned | |
| K | 20% excise tax on excess golden parachute payments | Mentioned | |
| L | Substantiated employee business expense reimbursements | Mentioned | |
| M | Uncollected social security or RRTA tax on group-term life insurance, former employees | Mentioned | |
| N | Uncollected Medicare tax on group-term life insurance, former employees | Mentioned | |
| P | Excludable moving expense reimbursements, Armed Forces or intelligence community | Mentioned | |
| Q | Nontaxable combat pay | Mentioned | |
| R | Employer contributions to an Archer MSA | Mentioned | |
| S | Contributions to a 408(p) SIMPLE plan | Left out | |
| T | Adoption benefits | Mentioned | |
| V | Income from exercising nonstatutory stock options | Mentioned | |
| W | Employer contributions to a health savings account | Mentioned | |
| Y | Deferrals under a 409A nonqualified plan | Mentioned | |
| Z | Income from a nonqualified plan that fails section 409A | Mentioned | |
| AA | Roth contributions to a 401(k) plan | Left out | |
| BB | Roth contributions to a 403(b) plan | Left out | |
| DD | Cost of employer-sponsored health coverage | Left out | |
| EE | Roth contributions to a governmental 457(b) plan | Left out | |
| FF | Benefits under a small employer health reimbursement arrangement | Mentioned | |
| GG | Income from qualified equity grants, section 83(i) | Mentioned | |
| HH | Total deferrals under section 83(i) elections | Mentioned | |
| II | Medicaid waiver payments excluded under Notice 2014-7 | Mentioned | |
| TA | Employer contributions to a Trump account, section 128 | Mentioned | |
| TP | Cash tips reported to the employer | Mentioned | |
| TT | Qualified overtime compensation | Mentioned | |

## The interview

**9. What does the interview not ask that you need?** Today it asks for: filing status, names, occupation, address, whether anyone may be a dependent, each W-2, interest, dividends, whether there is other income, itemizing, estimated payments, direct deposit, and the SSNs, dates of birth and bank details.
- It does not yet ask about digital assets, whether someone else can claim the client, blindness, an Identity Protection PIN, or the Presidential Election Campaign Fund. Which of these do you want?

**10. What should happen when the client does not know something?**
- Today: the item is left for you as an open question, and the client can finish without it.

**11. May a client finish without a private detail, such as a bank account number or a spouse's SSN?**
- Today: no. The interview stays open until every private detail is filled in. A client who cannot find an account number has to change the direct deposit answer.

**12. What if the client does not know their filing status?**
- Today: it is left for you, and nothing is asked about a spouse. Would you rather speak to the client before the interview goes on?

**13. If the client's answer differs from a confirmed form, which one should stay until you decide?**
- Today: the form's value stays, and you see a note with what the client said.

## Your practice and compliance

These need your decision, some of them together with your attorney. The research behind them is in [COMPLIANCE.md](COMPLIANCE.md).

**14. How long should we keep each client's documents and answers, and who deletes them?** The FTC Safeguards Rule generally requires disposal within two years after the last use, unless there is a legal or business need. You also have your own duties to keep copies of returns.
- Today: rejected files are deleted at once. Nothing else is deleted yet.

**15. Can you get the Section 7216 consent wording from your attorney?** It should cover storing the documents, the AI interview service (Cerebras), the document reader (planned: Microsoft Azure) and the sign-in service (Clerk). No interview with a real client can start without approved wording.

**16. For a joint return, does each spouse need to sign the consent?**
- Today: one signature per interview.

**17. Do you already have a written information security plan (WISP), and who is the Qualified Individual named in it?** CPAgent would have to be added as a service provider.

**18. What do you need from us before you can use CPAgent as a vendor?** For example a confidentiality agreement, a security questionnaire or a SOC 2 report.

**19. Do you already tell clients that you use outside service providers, and how?** We can show your wording when they sign up.

**20. Is it acceptable that a document reading service sees the whole form, SSN included?** It would be under contract and in the United States. Microsoft keeps the file and the result for up to 24 hours, and we would delete both as soon as we have read them. The AI that runs the interview never sees SSNs.

**21. Do you have a preferred malware scanning service, or one you may not use?** Every upload has to be scanned before it is opened.

## Your work after the interview

**22. What do you want to see first when an interview is finished?** Planned: the reasoning for each line, flagged items, missing documents, open questions and suggestions.

**23. Is a filled IRS PDF enough to start with, and which tax software do you use?** An export to tax software is planned for later.

**24. How do you want to hear that a client is finished or stuck?** For example by email, once a day, or only inside CPAgent.

**25. How many clients would use this in the first season, and by when do you need it?**

## The numbers on the return

CPAgent now works out the lines of Form 1040 that follow from the facts collected. Lines it cannot be sure of stay empty, with the reason.

**26. Is a refund or an amount owed useful to you while it still rests on assumptions?**
- The assumptions are listed next to it, for example "not 65 or older" or "no other income".
- Today: the number is shown with its list. The other choice is to leave it empty until you have confirmed each one.

**27. Which of these should the interview ask every client?** None is asked today.
- Whether someone else can claim them as a dependent, and whether they are blind.
- Digital assets, foreign accounts, and the work authorization question that is new on the 2026 form.
- Health insurance from the Marketplace, gifts to charity, tips, overtime and car loan interest.

**28. May the calculation learn from the vault whether a person is 65 or older?** It would get only yes or no, never the date of birth. Today it assumes no, and says so.

**29. Should we read more boxes?** W-2 boxes 3 to 6, 1099-INT boxes 2, 3, 4 and 8, and 1099-DIV boxes 2a, 4, 5, 7 and 12. Today they are not used in the calculation.

**30. On a joint return, should we record whose W-2 each one is?** It matters for excess social security tax.

**31. What should we build next: dependents, head of household, or married filing separately?** Today the calculation stops partway for each of them.

**32. Should line 38, the estimated tax penalty, stay empty so that the IRS works it out?**

**33. Do you round to whole dollars?** Today: yes. Cents are added up first, and only the total is rounded.

**34. Should a line that is $0 show a 0 on the filled form, or stay blank?** Today: blank, except on the main totals (lines 9, 11a, 11b, 15, 16, 18, 22, 24a, 24c and 33).

**35. Is one PDF for each form fine, or do you want them in one file?** Today: Form 1040 and Schedule B are two files, which can both still be edited.

**36. Do you want your name, firm, PTIN and EIN filled in under "Paid Preparer Use Only"?** Today that part stays blank.

**37. Is the order of the summary right for you?** Today: flagged items, missing documents, open questions and suggestions on the first page, then how each line was filled in, then what to confirm. This is question 22 with something to look at.

**38. Is a summary of about eight printed pages too long?** Most of it is the reason and source of each line. A short version could leave out the lines that only add up others.

## Messages with your clients

You and your client can now write to each other inside CPAgent, apart from the interview.

**39. Should CPAgent send an email when a message is waiting?** It would only say that there is one, never what it says. Today: no email. Your client sees a new message the next time they open CPAgent. This goes with question 24.

**40. Is it right that messages stop when a return is closed?** Today: both of you can still read them, but nobody can write.

**41. Do you need to keep these messages, and for how long?** Today: they are kept with the return, and nobody can edit or delete one.

**42. May dates of birth be written in messages?** Today: Social Security and account numbers are refused, but dates are allowed, because you will want to name deadlines and appointments. We ask for a date of birth only under Private details.

## Answered

None yet.
