# Design

How the client portal (`apps/client-portal`) looks and why. Rewritten on 2026-12-28, when the first design was replaced. The CPA dashboard (`apps/cpa-dashboard`) is of the same family and has its own section, [The CPA dashboard](#the-cpa-dashboard).

## The idea

A tax interview is a conversation under an open sky, not a form in a dark room.

- **The sky** owns whole screens where the client has little to do: landing, sign-in, join, the notices and the finished state.
- **Daylight and paper** make up the working screens, consent and the interview. The client is usually at a table with paper forms beside the screen, copying numbers across, so those screens are light, large and plain.
- **Sand**, the colour of a cloud's sunlit side, marks one thing only: something is waiting for the client.

## Source

The user's CPAgent collection on Mobbin holds five sections from Origin, a personal-finance product. The [sky hero](https://mobbin.com/sites/sections/413d5855-3c1e-4a53-9115-0b3d897e50a7) is the one this design follows: a wide, calm, deep blue sky with sunlit clouds and very little on top of it.

We borrow the feeling only. The sky here is drawn by our own code. Origin's photographs, logo and wording are not used.

## What was replaced, and why

The first design followed the dark sections of the collection: near-black pages, a violet star, italic serif lead words, small spaced monospace labels and glows. Each is a fair choice alone. Together they are the look most AI-made sites share, and the user said the page looked like AI made it. Impeccable's critique and its automatic checks said the same.

| Removed | Why | Now |
|---|---|---|
| Near-black pages with faint gradients | The most common AI-made look, and hard on the eyes beside paper forms | Sky, pale daylight and white paper |
| The violet four-point star | Reads as "AI". The user will design a mark | Nothing. `components/AgentMark.tsx` is the one place to add it |
| Italic first word in every headline | A borrowed habit, repeated on every screen | Upright headlines in plain sentences |
| Monospace capitals for labels and buttons | Small, hard to read, and decoration rather than data | Sentence case in the text face, 15px or larger |
| Instrument Serif, Inter and JetBrains Mono | Seen on too many sites | Hedvig Letters Serif and Public Sans |
| Glows, and the lit horizon on the finished screen | Decoration | The sky opens again |
| Everything centred | Every screen had the same shape | One left edge shared by the bar, headlines and text. The landing page's opening is the exception: the user asked for it centred |
| The conversation alone in the middle | While CPAgent worked, for up to a minute, nothing on the page moved | The client's answers on a sheet beside it, filling in |
| Secure fields below the conversation | They sat at the bottom, where the client missed them | A tray at the top that stays in view |

## Tokens

They live in `app/globals.css`. Clerk's form repeats the values in `app/sign-in/[[...sign-in]]/appearance.ts`, because Clerk cannot read all of them from CSS.

| Token | Value | Use |
|---|---|---|
| `--sky-deep` | `#0e3a77` | The bar on working screens, the browser's own bar |
| `--sky` | `#17548f` | Buttons, focus rings |
| `--sky-press` | `#0f4276` | Buttons on hover |
| `--ground` | `#eaf1f8` | Working screens |
| `--paper` | `#ffffff` | Documents, forms and inputs |
| `--mine` | `#cfe1f2` | The client's own words |
| `--line` | `#cbd8e5` | Rules inside paper |
| `--edge` | `#7489a0` | Input borders (at least 3:1 on paper) |
| `--ink` | `#10263f` | Text |
| `--muted` | `#4a5d73` | Secondary text (still above 4.5:1) |
| `--sand`, `--sand-line`, `--sand-ink` | `#f7e6c6`, `#dcbc80`, `#553b0a` | Waiting for the client, and nothing else |
| `--positive` | `#1f6b47` | Saved, signed |
| `--error` | `#a8322b` | Errors |
| `--radius`, `--radius-paper` | 8px, 4px | Controls, paper |
| `--inset` | the larger of the gutter and the page margin | The shared left and right edge |

## Type

Both faces are openly licensed and self-hosted through `next/font`. The browser requests no fonts from other sites.

- **Hedvig Letters Serif** speaks: the name, headlines, the consent's title and the typed signature. It has one weight and is never italic.
- **Public Sans** works: everything else. It was drawn for U.S. government services, so figures and similar letters are easy to tell apart. Weights are 400, 500 and 600.
- Text is 17px or 18px and never below 15px, apart from the demo note.
- Amounts use tabular figures.

## The sky

`components/Sky.tsx` draws it and `components/sky-shader.ts` holds the shader.

- **Made from noise.** A small WebGL shader draws the gradient, high thin cloud, and cumulus that drift and slowly change shape. It adds no dependency.
- **The words stay readable.** The component measures the element marked `data-sky-clear` and the ends of the top bar. Clouds become less dense near them, so they break up along their own edges, and brightness behind text is capped. Over a simulated hour at four screen sizes, the lowest contrast measured on the landing page was 6.44:1.
- **Clouds frame the words.** On wide screens they gather to the sides of the words: both sides on the landing page, the right on screens with words at the left. On phones they gather above and below.
- **Where it moves.** It moves on the landing page and the finished screen. It is still on sign-in, join and the notices, where the client is reading or typing.
- **Reduced motion.** One frame is drawn and kept.
- **No WebGL, or no script.** A still picture shows instead. `public/sky-wide.webp` and `public/sky-tall.webp` are frames captured from our own shader, about 13 KB together, with extra room for centred words so that cropping never puts a cloud behind them (lowest contrast 7.58:1 across ten window sizes). Screens with words elsewhere darken the picture until the live sky is ready. If the shader's look changes, capture them again.
- **Light on devices.** It draws at most 420,000 pixels and 30 frames a second, and stops when the tab is hidden or the sky is scrolled out of view.

## Motion on the landing page

- **Arriving.** The title, the sentence and the button fade in together, as one group, clearing from a soft blur. They wait 0.45 seconds for the page to settle and take 1.7 seconds at an even pace. The first version took 0.9 seconds with a fast start: it was half complete about 0.1 seconds after the first paint and nine tenths complete after 0.3, while the page was still appearing, so nobody saw it.
- **Scrolling.** Below the sky, each element marked `data-fade` fades in once as it comes into view, rising 14px (`components/FadeOnScroll.tsx`).
- **The example** (`components/ExampleChat.tsx`) plays once when most of it is in view, for about 11 seconds:
  - A question appears, the answer is typed and sent, and its rows land in the CPA's record. "CPAgent is writing" shows before the next question.
  - It ends on the complete example. A button pauses, plays or replays it, and it waits while it is off screen or the tab is hidden.
  - The message box is a picture of the real one, not a control.
- **Nothing is ever hidden for good.** The page is sent complete. It stays complete without JavaScript, with reduced motion and in print. Parts still to come are transparent, not missing, so nothing shifts and screen readers find the whole text. Something that has not faded in yet shows at once when keyboard focus lands in it.

## While CPAgent works

A reply can take a minute, because of the model's rate limit. The wait shows what is really happening.

- **The sheet fills first.** Answers are recorded in the first seconds of a turn. The page reads the interview after 2 seconds, then at least 10 seconds apart, so new answers appear while the reply is still being written. A read that comes back after the reply is dropped.
- **A new answer settles in.** Its row takes the blue of the client's words, the value is written in from the left, and the row turns white again. Several at once arrive a moment apart. The sheet scrolls to them; the page does not.
- **The phrase changes** at random every 3 to 6 seconds, never to the same one twice in a row: writing, drafting, composing, noting that down. The list is in `lib/activity.ts`. Every phrase must be true, so none says CPAgent is checking rules, working anything out or reviewing.
- **A pen line** is written and lifted away under the phrase, and ink runs along the next blank line of the sheet. There is no spinner and no star.
- **After 12 seconds** a line says that the answer is saved, once it is, and that a reply can take up to a minute.
- **Screen readers** hear "CPAgent is writing" once, not each change.
- **Reduced motion.** The pen line and the ink stand still, complete. The phrase still changes, without the fade.

## Screens

- **Landing** (`/`, signed out):
  - The headline is "Your taxes, talked through.", always on two lines. It is centred in the sky below the bar, with one sentence saying that CPAgent is an AI interviewer and that the CPA prepares and reviews the return.
  - "Get started" goes to `/sign-in`. Below it, the page says an invitation code is needed.
  - Below the sky, a made-up exchange plays beside the record it produces, with the client's words as the source of each value. Then come four plain facts and a second "Get started".
  - It makes no claims about refunds, advice, certifications or security guarantees.
- **Welcome** (`/welcome`): the same page for everyone. The CPAgent name in the bar leads here from every screen. A signed-in client may stay, and the buttons read "Continue your interview" and go back to it.
- **Sign-in and join:** words at the left, one sheet of paper at the right. Stacked on phones.
- **Consent:** a sheet of paper with full-strength text at a comfortable measure. The signature is typed in the serif. The wording comes from counsel and is never edited here.
- **Interview:**
  - The agent speaks in plain text at the left. The client's words sit in blue slips at the right of the conversation.
  - The message box is docked at the bottom, with the paperclip that leads to the tax forms. The bar shows how many answers are left.
- **Your answers** (`components/AnswerSheet.tsx`), beside the conversation from 1000px wide:
  - A sheet of paper lists what is recorded, in groups, with the private details masked at the end. Blank lines and a count stand for what is still to come.
  - It is the client's own words for their CPA, and it says that it is not a tax form. It shows nothing worked out from the answers.
  - It stays in view and scrolls by itself.
  - On smaller screens the count in the bar opens it in a panel, and new answers are also listed under "CPAgent is writing". Nothing is added near the message box or the tray.
- **Private details** (`components/SecureTray.tsx`), at the top of the interview:
  - A sand tray under the bar takes its own space and stays in view while the conversation scrolls.
  - One field is open at a time, with the others one tap away, so the tray stays short even with seven fields.
  - Choosing direct deposit adds three: routing number, account type and account number. The type is two choices side by side. The numbers say where to find them before anyone gets them wrong.
  - It is as wide as the conversation when the sheet is beside it, and full width on small screens.
  - It folds to one line, and folds by itself on phones when the client taps the message box.
  - When a new detail is needed it opens, darkens once and is announced to screen readers, wherever the page is scrolled.
  - Once everything is saved, it stops being sticky and lists the masked values.
- **Tax forms** (`components/TaxForms.tsx`, `FormCheck.tsx`, `useDocuments.ts`): the client adds a W-2, 1099-INT or 1099-DIV and checks what was read.
  - **The way in** is a paperclip in the message box, a sentence under the interview's title, or a file dropped anywhere on the page.
  - **One line above the message box** says how far things are: sending, reading, ready to check, could not be read, not added. It is sand only when something waits for the client, and gone when there is nothing to say. A file that was not added stays on it until the client dismisses it.
  - **A white sheet** slides over the answers' side of the page, or rises from the foot on phones. The conversation stays where it was behind it. It shows the list of files, or one file to check. It is modal, because checking numbers against paper needs the client's whole attention.
  - **Checking** follows the paper: each line has the box's name, the box number and the value that was read. A value that was hard to read is on sand, with the words "Hard to read. Compare it with your paper." A line can be left out, and CPAgent then asks for it in the chat. Where nobody will ask, on a form beyond the number the client gave, it says that the CPA will see it. A form without a readable employer or payer name says before the client tries that it cannot be used, and what to do instead.
  - **One decision for the whole form.** "Nothing on this form counts until you accept it" stands beside the button.
  - **"Have you told us about this form already?"** is asked when a form looks like something in the answers. Nothing is chosen in advance. "It is a separate form" needs a second tick, "I have two different papers", because a wrong answer counts income twice. The other form's employer or payer and amounts are always shown. If they cannot be, the question cannot be answered yet, and it says so.
  - **What is not read** is listed under "Also on this paper", for the CPA.
  - **Removing a file** asks once more, in place, and deletes it.
  - Files are named by what is on them, or by when they were added. Their own names are never sent, because they often hold personal details. The client is never offered the file itself: only the CPA can open it.
  - After the interview is submitted, the forms can be looked at from the finished screen, but not changed. Those left undecided say that the CPA will look at them. If that happens while the sheet is open, it stays open and says so. The closing screen waits until the client closes it.
- **Messages** (`components/Messages.tsx`): what the client and their CPA write to each other, apart from the interview.
  - **The way in** is "Messages" in the bar, from consent to the finished screen. A sand badge says how many are new. In the interview on phones a speech bubble stands for the word, and "answers" is left out of the count.
  - **A white sheet** opens as it does for the tax forms. It says that the CPA reads what is written there and CPAgent does not.
  - A client with returns for several years chooses which one they write about. The sheet opens on the one with something new.
  - A message with a Social Security or account number is refused, and the words stay in the box to be corrected. Dates are allowed.
  - If the interview ends while the sheet is open, the closing screen waits until the client closes it. What they had written is still there.
- **Finished:** the sky again, moving, with "That is everything" and the client's first name. If the client added tax forms, a quiet link opens them.

## Rules

- Say it in plain words. Buttons name what they do. No emojis, no exclamation marks.
- One main action per screen.
- Sand is never decoration.
- Every input has a visible label. The message box is the exception: its label is read by screen readers and its placeholder is shown.
- Focus is always a 3px ring: blue on light, white on the sky and the bar.
- Controls are at least 44px tall.
- Text keeps at least 4.5:1 contrast.
- Motion explains a change or belongs to the sky. The landing page may also fade things in and play its example. The interview moves only while CPAgent works and when an answer lands on the sheet.

## Demo mode

`PORTAL_DEMO=1 npm run dev -w @cpagent/client-portal`, then `/?step=landing|join|consent|interview|secure|bank|slow|documents|finished`. Sign-in is at `/sign-in` and the welcome page at `/welcome`. `bank` has the three bank details waiting. `slow` answers like the real model at its limit: whatever is typed, the sheet fills after about a second and the reply comes after 24. `documents` has made-up tax forms: one hard to read, one that may be a copy, two alike in one file, one that could not be read and one that is done. Any file added in demo mode becomes the same 1099-DIV after six seconds.

## The CPA dashboard

`apps/cpa-dashboard`, port 3002. A working tool for one CPA who goes through many returns at a desk: dense, calm and quick to scan. The client's side is a conversation; this side is a record with its evidence beside it.

### What it takes from the client portal, and what it changes

- **The same:** the tokens, the two typefaces, the deep blue bar, white paper on pale daylight, the 3px focus ring, and sand for one thing only. Here sand means that something waits for the CPA.
- **No sky and no illustration.** There is no screen here on which the CPA has nothing to do.
- **The serif** speaks only in the name and the page headings.
- **Tighter:** text is 15px (the client's is 17px), controls are 36px tall with a mouse and at least 44px with touch, and corners are 6px. Lists and tables are divided by lines, not made of cards.
- **Motion** is limited to scrolling to a place that was asked for, and it jumps there with reduced motion.

### Screens

- **Clients** (`/`): one table in four groups, with what waits for the CPA first and the longest wait at its top. An invitation code is shown once, in the page's memory only. Anything that would take it away asks first.
  - A return with new messages is listed under "Waiting for you", wherever it stands, with a sand link that opens them.
  - A return can be opened for any year a client does not have yet, at their newest return. The year is on the button, an unusual one is pointed out, and when the usual year is taken nothing is chosen, because a year cannot be changed afterwards.
- **A return** (`/cases/[caseId]`): the record on the left, the evidence on the right.
  - **Needs your attention** comes first, in three groups: *Decide* (on sand), *Unresolved with the client* and *Check*. One gap is listed once. After the interview, items that nobody answered are listed too, so a return ended early never looks complete. A tax form that was turned down is under *Check*, and an exact copy of an accepted form is named as one. The CPA can still use it.
  - **Computed return** follows: the lines of Form 1040 in the order and under the headings of the paper, as the tax engine works them out now.
    - The refund or the amount owed is one sentence, and always says how many assumptions it rests on. While something is missing, it says that there is no result yet.
    - What is missing is said once, above the lines, with how many lines stay empty because of it.
    - Each line shows its reason and its own assumptions. "Details" opens the question to confirm, the answers and lines it uses, and where the rule is published. Answers and lines are links.
    - Lines that are $0 or empty are counted under the table and shown on request. Empty is never written as $0.
  - **Filled IRS forms** come once the interview is finished: Form 1040, and Schedule B when it is required, each its own file. Below each is the list of what is blank on it and why. A form opens like the original file does, after a line that says which private details it shows.
  - **Answers** are a table: item, answer, where it comes from. Every source is a control that opens the message or the box beside it, marks it with a ring and moves the focus there. "Back to the source" returns.
  - **A change** needs a value and a note on where it comes from. The earlier value stays, struck through, under the new one.
  - **The evidence panel** has three tabs: the conversation (read-only), the tax forms, and the messages with the client. The third is where the CPA writes, and its tab says how many are new. A message counts as read only once it is on the screen. It stays in view and scrolls by itself. Below 980px it follows the record.
  - **A step** such as "Send it back" first says what it means for the client, and what CPAgent does not do. Closing is final, says so, and is the only red button there. If the return has moved on since the page was opened, nothing is changed and the page says so.
- **Detailed summary** (`/cases/[caseId]/summary`), once the interview is finished: one sheet to read from top to bottom, or print. What the CPA has to act on comes first (flagged items, missing documents, open questions, suggestions) and fits on the first page. Then come the reason, values and sources of every line, the assumptions, and what is left out. On paper there is no bar and no button.
- **Consent wording** (`/consent`): the active text as clients see it, and a form for a new version. Whether counsel approved it is a question with nothing chosen.

### Private things

- **Private details** are masked. Seeing one needs a reason, which goes in the audit log. It shows for 2 minutes, one at a time, and hides when the tab is left or another is opened. An answer that arrives after that is not shown.
- **Entering a private detail.** What a return needs and nobody has entered is listed as "Not entered", as the contract says (`IDENTIFIER_REQUIREMENTS`), and the CPA can enter it until the return is closed.
  - Replacing one asks first and says that the old value is no longer used. Nothing is replaced that the page did not show.
  - The value leaves its field as it is sent and does not come back: only the masked form does.
  - An SSN can take the place of an ITIN, and the other way round: a person has one taxpayer number. The vault checks that the old value is still the one the CPA saw.
  - The audit log records who entered a detail and when. The page says that, and that it does not show it itself.
  - The checks and their wording are shared with the client portal (`packages/web-kit/src/identifiers.ts`).
- **The original file** shows the client's Social Security number. The page says so before the link appears. The file opens in its own tab, under a neutral name, and never becomes part of the page. The filled IRS forms open the same way (`components/PrivateFile.tsx`, `lib/private-file.ts`).
- The browser's title is the same on every page, because a client's name does not belong in the history.

### Rules

- **A part that did not load says so,** in a red-bordered note in its own place, and "Needs your attention" then says that it may be incomplete. A failure never looks like "nothing".
- **The page works out no tax and advises nothing.** It shows what was recorded, what was read, what is open, and the lines the tax engine computed, never without their assumptions.
- **Focus is never lost.** Closing a question returns it to the control that opened it. When that control is gone, it goes to the heading or the card.
- A question or a warning opens in place, under the control. There are no dialogs, except the browser's own before a page with an unsent invitation code is left.

### Demo mode

`PORTAL_DEMO=1 npm run dev -w @cpagent/cpa-dashboard`, then port 3002. The practice is made up, and actions change it until the server restarts. Dana Whitfield's return has something of everything, and the only computed return. That one is fixed: it does not follow changes made in demo mode. Luis Ferrer's was ended early. Iris Novak's has parts that do not load.

## Working with Impeccable

The design skill is installed in `.claude/skills/impeccable`. Its product notes are in `apps/client-portal/PRODUCT.md`, and the direction it recorded is in `apps/client-portal/.impeccable/surfaces/`. This file stays the reference for the design.
