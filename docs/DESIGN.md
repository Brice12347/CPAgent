# Design direction

## Source

The CPAgent collection on Mobbin holds five website sections, all from Origin, a personal-finance product:

| Section | What it shows |
|---|---|
| ["Ask anything" hero](https://mobbin.com/sites/sections/c064ac2a-c44d-4ef8-a05d-41afba1778d0) | A chat input centered on a near-black page |
| ["Solve your greatest business challenges" hero](https://mobbin.com/sites/sections/8f04ae13-2a06-4368-8224-4c133eb6ba06) | A full-bleed forest photograph with a dark overlay |
| ["See beyond the numbers" features](https://mobbin.com/sites/sections/31245308-a6de-411d-9c6a-6b1008729062) | Two dark cards with a portfolio chart and allocation bars |
| ["Manage money together" feature](https://mobbin.com/sites/sections/a7f3f847-7044-4ab7-b41a-fd16db421495) | A black disc with an eclipse glow, and initials chips |
| [Sky hero](https://mobbin.com/sites/sections/413d5855-3c1e-4a53-9115-0b3d897e50a7) | A full-bleed sky photograph under the navigation bar |

We borrow the principles below. We do not copy Origin's brand, logo, photographs, illustrations or wording. CPAgent keeps its own name and voice.

## What makes these sections appealing

### 1. Calm and dark, not black

- The background is a near-black charcoal, about `#0E0F11`, not pure black, so it feels soft rather than harsh.
- Cards sit one step lighter, about `#1A1B1E` to `#222326`, with a faint top-to-bottom gradient. Depth comes from these small changes in value, not from shadows.
- The palette is almost colorless. Color is saved for meaning:
  - one small accent mark (a violet four-point star);
  - the data itself (green for a gain, and muted blue, yellow and teal series).

  So when color appears, it is information.

### 2. Editorial serif headlines with one italic word

- Every headline is a large, light, high-contrast serif, set tight and centered.
- The first word, sometimes the first two, is in italic: "*Ask* anything", "*See* beyond the numbers", "*Monitor* real-time performance", "*Manage* money together".
- This one move gives the site its voice. It reads like a well-made publication, and finance feels personal instead of corporate.

### 3. Three type voices, each with one job

- **Serif:** headlines only.
- **Sans-serif:** body copy, small, in a muted gray (about 60% white). It is kept to two or three centered lines with a narrow measure.
- **Monospace, uppercase, letter-spaced:** labels and controls, such as "GET STARTED", "LOG IN", "PORTFOLIO" and "ASSET & RISK". Monospace numerals for data, such as "+5.0".

The split makes the hierarchy obvious without bold weights or many sizes.

### 4. Very few elements per view, lots of space

- Each section makes one statement: a headline, a sentence of support, and one object (a chat bar, a chart, a disc).
- Everything else is negative space. The page never asks the reader to choose between many things.

### 5. Controls that are quiet until they matter

- **Primary action:** a small solid white rectangle with dark monospace text and an arrow ("GET STARTED →").
- **Secondary actions:** plain text links.
- **Navigation:** items sit in low-contrast dark chips.
- **The chat input** is a single dark rounded bar with a soft border and a round send button. It is the most relevant element for CPAgent.

### 6. Soft glow and natural imagery for trust

- The eclipse disc is a black circle with a cool blue-white halo. It draws the eye to the center with light alone.
- The photographs, a forest canopy and open sky, are calm and wide, under a dark wash so the white type stays readable.
- The effect is quiet confidence, which suits a product that handles people's money.

### 7. Small, precise data details

- Data panels use hairline dividers, small uppercase captions, thin progress bars and dashed "target" lines.
- Initials appear in outlined circular chips ("NS", "JS").
- These details signal care and precision without adding noise.

## How CPAgent applies it

CPAgent's client portal is a working tool, not a marketing site, so the principles are applied to these screens:

- **Sign-in:** centered, one serif headline with an italic lead word, and the Clerk sign-in form styled dark to match.
- **Join with an invitation code:** one centered card, one input and one primary button.
- **The Section 7216 consent:** a readable document card. Long text sits in a comfortable measure, in the sans-serif at a readable size, never in the muted small style. The signature field and the "I agree" action go at the end.
- **The interview:**
  - A centered conversation column on the dark background.
  - The input bar is styled like the "Ask anything" chat bar.
  - Agent messages appear as plain text, and client messages in a slightly lighter bubble.
  - A small monospace progress label shows what remains, for example "6 ITEMS LEFT".
- **Secure fields:**
  - Shown for every identifier still needed, in a distinct card labelled in monospace ("SECURE", "SOCIAL SECURITY NUMBER").
  - They carry a short line saying the value is encrypted, is never shown to the AI, and goes only to the CPA.
  - A saved field shows its masked value, for example `***-**-6789`.
- **The finished state:** a calm closing view, centered, with the glow treatment.

### Tokens

| Token | Value |
|---|---|
| Background | `#0E0F11` |
| Surface | `#17181B` |
| Raised surface | `#1F2023` |
| Hairline border | `rgba(255,255,255,0.08)` |
| Text | `#F2F2F0` |
| Muted text | `rgba(242,242,240,0.6)` |
| Faint text | `rgba(242,242,240,0.4)` |
| Accent | one cool violet (about `#8B8CF8`), used sparingly, for example the agent's mark and focus rings |
| Positive | a muted green |
| Error | a muted red |
| Radius | 14px for cards, 12px for inputs, fully round for the send button and chips |

### Type

All three faces are openly licensed and self-hosted through `next/font`, with no font requests from the browser at run time:

- **Serif:** Instrument Serif, which has a true italic.
- **Sans-serif:** Inter.
- **Monospace:** JetBrains Mono.

### Images

No stock photographs at first. The glow and depth come from CSS gradients. Any future photograph must be licensed and calm, in the spirit of section 6.

### Accessibility

The dark, muted style must still meet WCAG AA:
- Body and form text keep at least 4.5:1 contrast. The faint text style is for decoration only, never for content.
- Focus states are always visible.
- Every input has a label.
