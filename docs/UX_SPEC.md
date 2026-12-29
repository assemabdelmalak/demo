# UX SPEC — Radd Menu

## 1. Design direction

**Diner app: "the restaurant's menu, made easy to read".**
- The restaurant's brand leads: logo, cover photo, one primary colour, and a font pair from a curated list.
- Radd appears only as a small "Powered by Radd" line in the footer (hidden on paid plans if the owner chooses).
- The memorable element is the **table bar**: a living strip of the friends at the table (avatars in their colours) that turns ordering into a shared moment.
- Everything else stays quiet and disciplined: generous dish rows, clear prices, calm motion.

**Console: "a calm tool for a busy room".**
- Dense where it helps (allergen matrix, live floor).
- Big tap targets where staff have wet hands (kitchen, floor).

**Avoid generic AI-UI tells:**
- cream backgrounds with terracotta accents;
- tracked all-caps eyebrow labels;
- identical rounded cards with soft grey shadows everywhere;
- gradient washes;
- "→" appended to every button.

Use corner radius by hierarchy, not one radius for everything.

## 2. Typography

| Role | Typeface | Notes |
|---|---|---|
| Diner default | **Readex Pro** (variable; designed for Arabic and Latin together) | Body 16 px / 1.55 (Arabic) and 16 px / 1.5 (Latin). Dish names 17–18 px, weight 600. Prices use tabular numbers. |
| Diner alternates (owner picks) | **Alexandria** (modern geometric) · **Noto Naskh Arabic + Noto Serif** (classic) · **El Messiri** for headings only + Readex Pro body (festive) | Self-host all fonts with `next/font`, subset Arabic + Latin, `display: swap` |
| Console | **IBM Plex Sans Arabic + IBM Plex Sans** | 14 px base for dense tables, 16 px for forms |
| Kitchen display | IBM Plex Sans Arabic, 24–32 px | Read from 2 m away |

Type scale (diner): 13 / 15 / 16 / 18 / 22 / 28 px. Lines are capped at about 70 characters in dish descriptions. Arabic text gets slightly more line-height than Latin.

## 3. Colour: restaurant theme presets

Every preset defines `surface`, `ink`, `muted`, `primary`, `onPrimary`, `accent`, `line`. Owners can override `primary`; contrast is auto-checked to WCAG AA and auto-adjusted for `onPrimary`.

| Preset | surface | ink | muted | primary | accent | line | Mood |
|---|---|---|---|---|---|---|---|
| **Zaatar** (default) | #FFFFFF | #1F2A1C | #5B6656 | #4E6B2F | #B8892B | #E3E8DD | Olive and thyme; mezze houses |
| **Corniche** | #F7FAFB | #0E2A3B | #4D6472 | #0F6E8C | #F2B134 | #DCE6EB | Seaside, fish restaurants |
| **Sumac** | #FFFFFF | #241418 | #6E5A5E | #8E1B3A | #D9A441 | #EEE1E4 | Grills, wine bars |
| **Rooftop** (dark) | #1B1D24 | #F3F1EC | #A9ABB3 | #E5484D | #7DD3C0 | #2C2F38 | Bars, nightlife |
| **Plain** | #FFFFFF | #1A1A1A | #616161 | #2B2B2B | #2B2B2B | #E6E6E6 | Brand-neutral |

**System colours** (not themeable):
- success #1E7A46
- warning #A15C00
- danger #B42318
- info #1D5FA8
- allergen "contains" #B42318
- "may contain" #A15C00
- "not present (confirmed)" #1E7A46
- "not confirmed" #5F6B7A

Allergen states always pair colour with an icon and text.

**Participant palette** (12, distinct on both light and dark): #E4572E #17BEBB #FFC914 #76B041 #2E86AB #A23B72 #F18F01 #6A4C93 #1B998B #C5283D #3D5A80 #8AC926.

## 4. Spacing, shape, motion

- **Spacing:** 4-px grid, scale 4/8/12/16/20/24/32/40.
- **Corner radius by hierarchy:**
  - sheets 20 px (top corners only)
  - dish images 12 px
  - buttons 12 px
  - chips 999 px
  - inputs 10 px
  - allergen card 6 px (more "official")
- **Elevation:** only sheets and the table bar float. Dish rows are flat, separated by 1 px `line` dividers.
- **Motion:**
  - Bottom sheets slide at 220 ms ease-out.
  - The table bar pulses once when someone joins or sends.
  - Status chips cross-fade.
  - No entrance animations on lists.
  - Respect `prefers-reduced-motion`.

## 5. RTL rules

- Use logical CSS properties only (`ms-`, `me-`, `ps-`, `pe-`, `start`, `end`). Tailwind v4 logical utilities.
- **Mirror** chevrons, back arrows and swipe directions.
- **Do not mirror** media controls, the QR code, numbers, or the clock icon.
- **Prices:**
  - LTR runs inside RTL text are wrapped with `<bdi>`.
  - The currency symbol position follows the locale: `$6.50` in both; `580,000 ل.ل.` in Arabic and `580,000 LBP` in English.
- **Mixed-script dish names** (e.g. "Fattoush فتوش"): render the primary-locale name first and the secondary below in `muted`, at 14 px.

## 6. Diner screens

### 6.1 Table entry (`/t/{qrToken}`)

- **Header:** cover image (16:9, max 180 px tall, thumbhash placeholder) with the logo overlapping its bottom-start edge, then the restaurant name.
- **Status line:** "Table 12 · Open until 23:30", or "Closed now — browsing only".
- **Table pill:** if a session is open, show "3 people are at this table" with avatars and a "Join" button.
- **Language switch** sits top-end: "EN" / "ع" / "FR" segmented control, only for enabled locales. English is shown first until the diner switches or the restaurant's default is another locale (ADR-009).
- **The menu renders immediately below.** No joining is needed to browse.

### 6.2 Menu

- **Sticky category tabs.** Horizontal scroll with a scroll-spy underline in `primary`.
- **Menu layout** (a restaurant setting, owner 2026-12-11; the owner chooses, diners get no switch):
  - **One list** (default): every category on one scrolling page; tapping a tab scrolls to it.
  - **One category at a time:** only the chosen category is shown; tapping a tab switches to it, the first category opens, and the selected tab has the `primary` underline. Search still covers every category.
- **Search** is an icon in the tab row. It expands into a full-width field with filter chips under the bar (P3-T05.b, ADR-054):
  - dietary chips (vegetarian, vegan, pescatarian, halal; only those some dish fits)
  - "Exclude allergens" (opens a panel in place with the 14 allergens and the severe-allergy reminder; the chip then reads "Excluding 2")
  - max price slider (cheapest to dearest dish, round steps; its top is "Any price")
  - spice (any, not spicy, up to 1 chilli, up to 2)
  - With a filter on, the results take the menu's place even with nothing typed. Excluding allergens follows ALLERGEN_SAFETY §4: the matches, then a folded "Not confirmed (ask staff)" group with its count, then a line saying how many dishes were hidden. "Clear filters" resets them. With no JavaScript the chips' fields go with the search form ("Show dishes").
  - As the diner types, the results take the menu's place, best first, with the matching words highlighted in the name and description (either script); a dish found by its name in another language shows that name under its own. Nothing found says so and offers "Clear the search" and "Back to the full menu". Close or Escape ends the search. It also works with no JavaScript (the field's form sends `?q=`). ADR-054.
- **Dish row:**
  - Text column: name (600), 2-line description (`muted`), tags as small icons (vegan leaf, chilli ×n, star for chef pick).
  - Price block at the end edge: base currency on top, secondary currency below in `muted` 13 px.
  - Thumbnail 84×84 at the end edge.
  - Unavailable dishes show at 50% opacity with the chip "Not available today".
- **Footer:**
  - LBP rate disclosure: "Prices in USD. LBP at 89,500 per $1, set by the restaurant." (the mirror sentence for a menu priced in LBP; shown only when the second price line is, ADR-051).
  - Allergen notice link, privacy link.

### 6.3 Dish sheet

- Photo, full width, 4:3. Name in the primary and secondary locale. Description.
- **Key ingredients** as a wrap list. Removable ingredients show a "can remove" tag.
- **Options:**
  - Group title with its rule ("Choose 1", "Up to 2").
  - Radio or checkbox rows with the price delta.
  - Options with allergen impact show a small allergen icon with a tooltip.
- **Quantity stepper.** **Note** field (140 characters).
- **Allergen section** follows ALLERGEN_SAFETY §4.
- **Sticky bottom CTA:**
  - Joined and ordering allowed: "Add to my order · $6.50".
  - Not joined: "Join table to order".
  - Browse-only: "Ask about this dish" (opens chat pre-filled).

### 6.4 Join sheet

- Title: "Who's ordering?"
- Name input with the hint "Your friends will see this name".
- Emoji picker (optional).
- Primary button "Join table 12".
- Small print: "No account needed. We don't collect your phone number."
- **As built in P4-T02.b** (ADR-059): under the menu's header a table pill ("Table 5 · 3 people" with the active people's colours and first letters, never names) opens the sheet; the name is kept on the phone from the last join; eight emoji to pick from. A locked table's newcomer sees "Waiting for your table" in the sheet (asked again every 3 s, turned away after 120 s with "Ask your table to let you in" and **Ask again**); the host sees each waiting person under the pill with **Let in** and **Not now**. No pill at a `browse_only` table. At a `staff_entry` table the pill reads **Join to see your order** (P4-T13).

### 6.5 Table bar and Table sheet

- **Table bar** (64 px, sticky bottom):
  - avatars (max 5, then "+3");
  - "Table 12";
  - my items count badge;
  - my running total in base currency.
- **Table sheet:** tabs **Mine | Table | Bill** (GROUP_ORDERING §11).
  - **Status chips:**
    - Draft (outline)
    - Waiting for approval (amber)
    - In the kitchen (blue)
    - Ready (green)
    - Served (grey)
    - Not accepted (red, with reason)
  - **Send confirmation** is a full sheet: list of items, total, warnings, and the "Send to the kitchen" button.
- **As built in P4-T07** (ADR-061): the bar shows "Table 12", the person's dish count and their own lines' total; a shared dish counts in full for the person who added it until the bill (Phase 5) splits it, and the Table tab says so. The sheet has **Mine** and **Table** (Bill comes with Phase 5). Mine holds the drafts (Change, Remove, Share), "I'm ready to order", the sent lines and "Shared with you"; Table holds "3 of 4 ready", the host's "Ask before letting new people in", and each person's lines and subtotal. "Not accepted" also covers a line staff voided after accepting it. People waiting to be let in stay under the table's pill.
- **As built in P4-T08.b** (ADR-063): **Send my order** under the drafts in Mine (off, with the reason, while a draft is no longer available) and the host's **Send everyone's ready orders** under "1 of 2 ready" in Table. Both open the send confirmation: each line with its choices, note and price, "Price updated from $4.50 to $5.00" on a re-priced line, why a line cannot go, the total in both currencies before service and tax, and **Send to staff** (staff approve first) or **Send to the kitchen** (straight to the kitchen). The host's sheet lists the lines under each ready person.
- **As built in P4-T11** (ADR-065): **Call staff** sits first in the header's top-end row at a table (hidden without JavaScript); its sheet offers **Call waiter**, **Water, please**, **Request the bill** and **Help with an allergy**, lists the phone's calls as **Sent** or **On the way**, and says that asking for the bill only tells staff. The header button then reads "Staff called" or "On the way". The Table sheet has **Call staff** under its title, and the dish sheet's allergen footer has **Call staff** at a table, which asks for allergy help at once. No joining is needed to call.
- **As built in P4-T08.c** (ADR-067): where each phone orders on its own (group ordering off), the sheet is **Mine** alone, with no tabs, no "I'm ready", no **Share** and no host's controls, under the line "Only you see your order: each person at this table orders on their own. Totals are before service and tax." Each person sends their own order with **Send my order**.
- **As built in P4-T05.b and P4-T06** (ADR-062): once joined, the dish sheet's bottom bar has a quantity stepper (1 to 20) and **Add to my order · {price}**, with "No {ingredient}" boxes and a 140-character note above it; a draft's **Change** opens the same sheet with **Save changes**. **Share** opens "Share with…": everyone active at the table with a box (the owner always in), **Custom portions** with − / + per person, each part previewed (½, ⅓, ¼, n/d), **Stop sharing**. A shared line shows the sharers' colours and "Shared · your part ⅓"; lines others share with you show under "Shared with you" without buttons. A draft whose dish or option was switched off shows "No longer available".
- **As built in P4-T12** (ADR-065): the Table sheet ends with **Leave the table**, which asks in place ("What you already sent stays on your order…"); the host sees **Remove {name}** under each person with nothing ordered.
- **As built in P5-T02.b** (ADR-070): the running total and each subtotal in **Table** count a person's exact part of a shared dish. The sheet has the **Bill** tab (§6.6); where each phone orders on its own it has two tabs, **Mine** and **Bill**. Once the bill was asked for, **Mine** says so, a draft has no buttons, "I'm ready" and the ready counts go, and a dish sheet says "The bill has been asked for…" in place of **Add to my order**, until staff open the table again.
- **As built in P4-T13** (ADR-065): at a staff-entry table the sheet says "Your waiter takes the order and adds each dish for the person it's for", has no **I'm ready**, no ready count or chips, and heads the lines **On your order**.

### 6.6 Bill

- **Mode switch:** "By person" | "Split equally".
- **Person card:**
  - avatar, name;
  - items with fractions;
  - Subtotal / Service / Total;
  - VAT included line;
  - big total in USD with LBP below;
  - status chip (Unpaid · Partly paid · Paid · Covered by Rami).
- **My card** is pinned first, then the others in join order.
- **Buttons:** "I'll pay for…" (multi-select sheet) and "Request the bill".
- **After payment:** "View receipt" and "Share on WhatsApp".
- **As built in P5-T02.b** (ADR-070, ADR-071):
  - **The switch** is the host's; the others read "By person" or "Split equally" and who can change it. With an equal split the host may tick **Also people who had nothing**. After a payment it stays as it is, with the reason. Amounts staff set show as "Set by staff".
  - **A card** shows only for someone with something on the bill (mine always): each dish with their part ("½ 1 × Hummus") and its amount, a discount, the subtotal, the service with its percentage, "incl. VAT" (or "VAT (11%)" where it is added on top), the total in both currencies and the status chip; "$5.00 paid, $3.00 left" when partly paid, and "New items added since your payment" (E9). When the table does not split by person, the sums end with what the person had and the big total is their **Part of the bill**.
  - **Whole table** follows the cards. Dishes still waiting for staff are counted in a line, since they are not on the bill yet.
  - **I'll pay for…** lists who still owes and how much, me ticked first, with what the chosen owe together and how I will pay (cash in dollars or LBP, card, Whish, OMT, or not sure yet). It says that nothing is paid by it. The table reads "Nour will pay for Nour and Rami · Whish"; mine has **Change** and **Take it back**.
  - **Ask for the bill** asks first, saying that nobody can add dishes after it and how many dishes were not sent. Then the tab says that staff know, and at which rate the LBP amounts were fixed.
  - **Where each phone orders on its own** asking stops my phone alone, and the words say so (the owner, 2026-12-24).
  - **Request the bill** in the call sheet opens this tab for a phone at the table; for a phone that has not joined it stays a call to staff.
- **As built in P5-T04.b** (ADR-073):
  - **View receipt** is on my own card once nothing of my part is left to pay, and on the thank-you screen. It opens in a tab of its own, so the table stays open behind it. **Share on WhatsApp** is on the receipt itself.
  - **The receipt** (`/receipt/{token}`, en and ar with the language switch; on a phone that never chose a language it opens in the restaurant's own, the owner, 2026-12-24): the restaurant, table and time; the person and their status chip; their dishes with parts, size and choices; the discount, subtotal and service when there are any; the VAT line as on the Bill tab (the owner, 2026-12-24); the total in both currencies with the rate. When the table did not split by person, the sums end with what they had and the total is their **Part of the bill**.
  - While the table is open it says that it can still change. Under the share button: "Anyone with the link can open this receipt."
  - The message holds the restaurant and time, the person with their total and status, and the link. The diner picks whom to send it to in WhatsApp; the app sends nothing.
  - A link that opens nothing (changed, or past 30 days) says "This receipt can't be opened" and what to check.

### 6.7 Assistant

- **Ask button:** a floating pill at the bottom end above the table bar: "Ask" / "اسأل". It does not cover prices.
- **Chat sheet** (90% height):
  - header with the assistant name, "Powered by the restaurant's menu", and a close control;
  - suggestion chips on first open, per locale;
  - messages;
  - input with mic? **No** (v1 is text only);
  - the disclaimer line.
- **Blocks:**
  - **dish chips** — inline, tappable, open the dish sheet;
  - **dish cards** — horizontal scroll;
  - **AllergenCard** — bordered, 6 px radius, stamp, rows, footer, Call staff;
  - **AddToOrder** — dish, options, price, "Add to my order";
  - **StaffHelp** — a full-width button.
- **Suggestion chips:**

| en | ar |
|---|---|
| What's popular here? | شو الأطباق المشهورة؟ |
| Vegetarian options | خيارات نباتية |
| Something light under $10 | شي خفيف بأقل من 10$ |
| Is anything spicy? | في شي حار؟ |
| I have an allergy | عندي حساسية |

### 6.8 Other states

- **Offline:** a top banner, "You're offline — showing the saved menu. Ordering will be back when you reconnect."
- **Invalid or regenerated QR:** "This QR code is no longer active. Please ask your server."
- **Restaurant suspended:** "This menu isn't available right now."
- **Session closed:** a thank-you screen with the receipt and a 5-star rating.
- **As built in P4-T12** (ADR-065): when staff close the table or it is let go after 90 idle minutes, the phone shows "Thanks for coming!", five star buttons ("Thank you for your rating." after a tap; only the number is kept, no comment) and **Back to the menu**. Since P5-T04.b, **View receipt** too, for someone who has one. A phone the host or staff removed sees "Ask your table to let you in".

**As built in Phase 3** (every diner screen at 360 px in English and Arabic, keyboard only, with axe; ADR-049 to ADR-058):
- **Table entry and menu:** the header, status line ("Table 12 · Open until 23:30"; nothing about opening hours when the restaurant entered none), language switch (only the menu's languages; the restaurant's default language applies until the diner switches) and the owner's layout, one list or one category at a time (ADR-050). No table pill or Join yet: tables and joining come with P4.
- **Dish rows:** as above, except that an unavailable dish keeps its name, description and price at full opacity in the muted colour (50 % failed contrast); its photo and icons fade. A dish whose required choice has run out also shows "Not available today"; a category closed by its schedule shows its hours (ADR-050, ADR-052).
- **Search and filters:** results best match first, not grouped by category; search and filters also work without JavaScript (`?q=` and the form's fields) (ADR-054).
- **Dish sheet:** a sheet over the menu, and a page of its own from a link, a reload or with no JavaScript. Options show their rule, their price change and, under each option, its allergen impact in words ("Adds: Milk", "Allergen impact of this option not confirmed") instead of a tooltip, which a phone cannot open. An optional single choice has "None"; a sold-out option is greyed out. No quantity, note or bottom button yet: "Add to my order" and "Join table to order" come with P4, "Ask about this dish" with P7 (plan question 2, ADR-052).
- **Offline:** the banner reads "You're offline — showing the saved menu. Saved 14:05." (no ordering exists to come back; at a table where diners order it adds "Ordering will be back when you reconnect." since P5-T02.b), and every allergen section of a saved page adds "This saved menu may be out of date. Please ask staff." Offline, a dish opens as its own page (ADR-055).
- **Text size:** the A / A+ / A++ choice sits behind a button in the menu header, not an overflow menu (there is none) (ADR-058).
- **Footer:** the allergen notice, the rate line, links to the allergen notice and the privacy page (both drafts for the owner), and "Powered by Radd" (the owner's choice, 2026-12-12).
- **Budgets (§10):** Lighthouse on a seeded `/t/{token}` fails below performance 0.9, accessibility 0.95, above CLS 0.05 or TBT 200 ms, and above LCP 2.0 s on a really slowed connection (1.5 s measured); the simulated LCP (2.1 to 3.0 s) is a warning. First JavaScript is 173 KB gzipped under a 180 KB ceiling instead of 130 KB: Next and React alone are about 132 KB (the owner's choice, ADR-057). Two font files (Latin and Arabic) are loaded, not subset further (ADR-058).

## 7. Console screens (summary — build with shadcn/ui)

| Screen | Key elements |
|---|---|
| Onboarding wizard | 6 steps: Restaurant → Currency & charges → Import menu → Review → Allergens → Tables & QR → Publish. Progress saved. |
| Menu editor | Category list (drag), item list (drag, quick 86 switch, price inline edit), item drawer with tabs (Basics · Prices · Ingredients · Allergens · Options · Visibility · Translations) |
| Allergen matrix | Sticky first column (dish), 14 columns with status cycle on tap, row "Confirm" button, filters, legend, counters ("38 of 52 confirmed") |
| Import review | Pages as numbers with how many dishes wait, a page's photo beside its dishes, edited in place, reasons to look in words; **Add the accepted dishes** with a question; then the summary: added, hidden, allergens not confirmed, **Show the imported dishes**, links to allergens and publishing (ADR-078) |
| Tables & QR | Areas, tables grid, "Print table tents" (layout picker + preview) |
| AI settings | Toggle, name, tone, upsell, FAQ editor, test chat panel side-by-side |
| Live floor (staff) | Table tiles coloured by state; side panel with pending rounds & calls; sound toggle; works in portrait on phones |
| Table detail (staff) | Participants columns, items with status, approve/reject, add item for…, bill tab with payments & change calculator |
| Kitchen display | Dark theme, columns by round, large text, tap to cycle status, station filter, timers with colour thresholds (8/15 min) |
| Reports (owner, manager) | The daily report: date, day before and after, Download CSV; main figures as cards, then what the bills came to, how it was paid, cash in the drawer, voided |
| Insights | KPI row, dish funnel table, questions & gaps list ("Fix now"), dietary demand bars, peak-hour heatmap, weekly report card |
| Settings / Team / Billing | Standard forms; billing shows plan, usage meters, "Renew via WhatsApp" |

**As built in Phase 2** (screens at 360 px and tablet width, English and Arabic):
- **Onboarding:** only step 1, "Create your restaurant" (name, menu link, default language, base currency). There is no wizard for the rest: while a restaurant has no menu, its settings page offers **Import a menu** or **Add dishes by hand** at the top (ADR-036; P6-T03.c, ADR-078).
- **Settings:** one page of sections that save on their own: Profile (with logo and cover), Languages, Currency & charges with the exchange rate and its history, Ordering, Theme (preset, colour with a contrast warning, a mini diner preview) (ADR-047).
- **Menu editor:** one category at a time, picked from chips (the owner's choice, 2026-12-09); the dish drawer has the tabs Basics · Prices · Ingredients · Allergens · Options · Visibility · Translations, which wrap to two rows on a phone; groups of options and kitchen stations have their own sections on the menu page; every drag also has Move up and Move down (ADR-038). A publish bar on the menu and allergens pages shows the published version and unpublished changes, with Preview, Publish (stats, the allergen warning, the diff) and the versions (ADR-041).
- **Allergen matrix:** as above; allergen choices save when tapped, and confirming stays a separate step with its checkbox (ADR-039). **Suggest allergens** (P6-T05, ADR-080) stands above the filters, for the selected dishes or else for all that are not confirmed, and in the dish drawer's Allergens tab for that dish; beside it: "It can miss an allergen: no suggestion doesn't mean it isn't there. Nothing is set until you choose it." In the drawer a suggestion is a dashed button under its allergen's statuses. The matrix has no room for reasons, so its suggestions are listed above it, dish by dish, five dishes at a time; each is tapped on its own and there is no button for all.
- **Tables & QR:** areas and tables, a new code with a warning that printed codes stop working, and the print dialog (A6 tent or four on A4, which tables, a preview) (ADR-043).
- **Team:** members with initials (never profile pictures), roles, PINs, invitations (send again, withdraw) and shared tablets; a tablet's `/switch` page shows who can switch in and a PIN pad (ADR-044).

**As built in Phase 4** (P4-T09.a, ADR-064):
- **Kitchen display** (P4-T10, ADR-064): dark, one card per order in the time it was accepted (table in 32 px, dishes in 24 px), a timer that turns amber at 8 and red at 15 minutes, staff's note, each dish a big button that moves it new → preparing → ready with Undo beside a started dish, **Bump order** for the rest and "Ready for the floor" when all is ready; station filter kept per tablet; a new order rings. Built for 1280 × 800 landscape. The floor lists the ready dishes ("Ready to serve", each with **Served**), badges the table's tile and rings when a dish is ready.
- **Waiter calls on the floor** (P4-T11, ADR-065): a **Calls** list under "Ready to serve", oldest first: the table, what was asked (waiter, water, the bill, allergy help), who and how long ago, the diner's note, **On my way** (the phone then says "On the way", and the call shows an "On the way" chip) and **Done**. A new call rings like a new order.
- **Table detail** (P4-T09.b, ADR-064, `/floor/sessions/{sid}`, from a table's tile): a header with the table, its state, people and minutes, **Add a guest without a phone** and **Move to another table**; one card per person (host, added by staff, left) with their lines (quantity, size, choices, left out, note, the diner's six status chips, who shares it, a refused or voided line's reason, the price struck through when off the order), the lines others share with them and their part, their subtotal before service and tax, and **Add a dish for {name}** (a picker over the published menu, with the 86 marks). A line's menu offers Move, Share (equal parts; not where each phone orders on its own) and Void (with a reason; a dish already in the kitchen only for a manager). Under the heading, at a staff-entry table: "Staff take the order: add each dish for its person" (P4-T13). **Close table** (asks first; refused while an order waits) and **Remove {name}** / **Turn {name} away** for someone with nothing ordered (P4-T12). Someone waiting at a locked table also has **Let {name} in** (ADR-059, staff section).
- **Required-choice warning** (P4-T09.c, ADR-052): in a group's drawer, switching off options until fewer are left than the group's fewest choices shows a red message naming the dishes diners could no longer order (a warning, not a refusal); the publish dialog lists the same dishes with the groups that ran out.
- **Live floor:** the orders waiting first on a phone, beside the tables on a tablet; each order with its table, sender, minutes, lines (size, choices, left out, note) and total, **Accept all** and **Review** (accept or decline each line with a reason the diner reads, **Decline all**, a note for the kitchen); a line's menu changes its quantity or takes it off; tiles by area with the state in words and a coloured edge (call, order waiting, bill asked, seated, free), people, minutes, badges; a sound for new orders, ready dishes and calls, on by default, switched per tablet. A **Staff take orders** chip on a staff-entry table's tile (P4-T13), "each on their own" on a table where group ordering is off (ADR-067), "Long-open table" after 4 hours.

**As built in Phase 5** (ADR-072, ADR-073):
- **Staff bill** (P5-T03.b): the table's detail has two tabs, **Order** and **Bill**, and opens on **Bill** once it was asked for. The Bill tab says how the bill is split and at which rate, then "Who will pay for whom" with a button for each note, the person cards (the phones' cards, with "paid too much: give it back" when it is), the whole table, and "Payments recorded" (how, how much, for whom and by whom, the cash and change, the tip, the reference's end, the time; a voided one struck through with its reason).
- **Record a payment** (a dialog): who it is for, ticked, each with an amount already filled in; how it was paid (Cash, Card, Whish, OMT, Bank transfer, Another way); the amount to pay in both currencies; for cash, dollars and LBP handed over with "Exact amount" buttons, the change to give with its suggestions, **Keep it all as a tip**, and the change really given; for the others a reference; a tip; who paid. One line says what is missing or left over, and the button carries the amount.
- **Changing a bill** (P5-T03.c): under the split and the rate, **Ask for the bill** or **Open the table again**, **Change the split** (until someone pays, then a line says why not) and, for managers and owners, **Give a discount**; each person's card also has **Discount for {name}** for them. The discount dialog: the whole bill, a person or a dish; what is already taken off there; percent or amount; a reason. "Discounts" lists those in force with their reasons and **Take off**. A recorded payment has **Void**, with a reason. The split dialog: By person, Equally ("Also people who had nothing"), or Set each part, with "$0.89 left to share out" until the parts come to the bill.
- **Live floor for owners and managers** (P5-T03.c; the owner's choice, 2026-12-24): the same floor and table detail, in their restaurant's pages after **Tables**.
- **Close table** (P5-T04.a): the dialog says who still owes how much, with **Open the bill**. A waiter goes no further; a manager or owner may write a reason and **Close anyway**. When someone paid too much, it says whom to give how much back before closing.
- **Print bill** (P5-T04.b): on the Bill tab once something is on the bill, and on the page of a table that closed. It opens the whole bill as a PDF in a tab of its own, in the restaurant's own language, 80 mm wide for a receipt printer; the browser prints it.
- **Reports** (P5-T05.b, ADR-074), for owners and managers, after **Live floor**: one business day at a time, with its date and hours. A date field with **Show**, **Day before**, **Day after** and **Download CSV**. Cards for tables, people, people per table and dishes sold, then bills in all, paid, left unpaid and tips; under them small tables: what the bills came to, how it was paid, cash in the drawer, and what was voided. Today says that open tables are not in it yet; a day without any says so in one sentence.
- **Floor:** a table asking for its bill rings, and its tile says **Bill asked**, as a chip when a call or an order comes first.
- **Where each phone orders on its own** (the owner, 2026-12-24): the tile says **Bill asked** while someone who asked has not paid. The Bill tab lists who asked, each with a button to let them order again; on **Order** their card says that they asked, with no **Add a dish**.

**As built in Phase 6** (ADR-076):
- **Import a menu** (P6-T03.a, `/r/{rid}/menu/import`, from a button on the menu page), for owners and managers: first what happens to the photos ("An AI service (Claude, by Anthropic) reads the pages. It may process them outside Lebanon.", only the menu in view, private, deleted about 30 days later, good light). Then **Take a photo** (phones and tablets) and **Choose files** (photos, PDF, CSV; several at once, or dropped). The pages are a list in the menu's order: a small picture, "Page 3", the file's name, a turn button, a handle to drag and a menu with Move up, Move down and Remove. A file that cannot be used is named with what to do instead (HEIC, Excel, too small, locked PDF, …). **Read 6 pages** uploads them with one bar and each page's own state, then the page follows the reading: what it is doing, "2 of 6 pages done", each page's state, "You can leave this page", **Stop this import**. When it is read: "Nothing is on your menu yet", the pages that could not be read with why and **Read again**, and **Discard this import**. With AI off: that, and **Add dishes by hand**.
- **Check your menu** (P6-T03.b, the same page once the menu is read): how many dishes are accepted, left out and to check; the questions about the whole menu as buttons (which currency, are three zeros left out, convert or not), each answer changeable; the menu's pages as numbers, each with how many dishes wait or a tick. Then one page: its photo (− and +) beside its dishes, above them on a phone. A dish shows its names, sizes and prices, what is printed when that differs, its texts, labels, allergens "to check after the import", its state in words, and why it needs a look. **Accept**, or **I've checked it, accept** under the reasons; **Edit** in place; **Leave out**, **Undo**, **Take it in**. Above the list: **All / Needs a look** and **Accept the 6 clear dishes on this page**. Below it: **Go on to page 3**, **Add a missing dish**, **Read this page again**. What AI translated says "Machine translation, check it"; **Fill in with AI** when a language is missing.
- **Adding the dishes** (P6-T03.c, the same page): **Add the 5 accepted dishes to your menu**, at the top of the review, asks once and says how many dishes nobody checked and that they are gone with the import. A category without a name in the restaurant's first language is named first. Then the summary: "5 dishes added to your menu", how many are hidden and how many have no confirmed allergens, with **Show the imported dishes**, **Check allergens** and **Go to the menu to publish**. It stays until the next import.
- **Translations** (P6-T04.b, a section of the menu page after Options): the menu's languages; how many texts have no translation, with **Translate missing** ("AI fills only what is empty and never changes your words"); on its own, how many dishes with confirmed allergens wait, with **Translate these too**, which asks first; then what AI wrote, five entries at a time, each beside the words it was made from, with **Looks right** and **Edit**; and the way to **Your own words**, a page with one card for each word (a field per language and a note). Dishes, categories and groups with such words say "Machine translation, check it". The same **Translate missing** and **Looks right** are in a category's drawer and on a dish's **Translations** tab, which has a sign while something there waits. When a dish's name or description is changed and its old translation is still there, the drawer says so above **Save** and offers to empty it.

## 8. Microcopy (core strings; full catalogs in `messages/*.json`)

| Key | en | ar |
|---|---|---|
| table.scanTitle | Scan to see the menu & order | امسح الرمز لتصفّح القائمة والطلب |
| join.title | Who's ordering? | مَن يطلب؟ |
| join.cta | Join table {label} | انضمّ إلى الطاولة {label} |
| item.add | Add to my order | أضِف إلى طلبي |
| item.unavailable | Not available today | غير متوفّر اليوم |
| table.sendMine | Send my order | أرسِل طلبي |
| table.sendReady | Send everyone's ready orders | أرسِل طلبات الجاهزين |
| table.ready | I'm ready | أنا جاهز |
| status.pending | Waiting for approval | بانتظار الموافقة |
| status.kitchen | In the kitchen | في المطبخ |
| status.ready | Ready | جاهز |
| status.served | Served | قُدِّم |
| status.rejected | Not accepted | لم يُقبَل |
| calls.waiter | Call waiter | نادِ النادل |
| calls.bill | Request the bill | اطلب الحساب |
| calls.water | Water, please | ماء من فضلك |
| bill.byPerson | By person | كلٌّ عن نفسه |
| bill.equal | Split equally | بالتساوي |
| bill.part | Part of the bill | الحصّة من الحساب |
| bill.ask | Ask for the bill | اطلب الحساب |
| bill.payFor | I'll pay for… | سأدفع عن… |
| bill.coveredBy | Covered by {names} | على حساب {names} |
| bill.vatIncluded | incl. VAT | منها ضريبة القيمة المضافة |
| receipt.view | View receipt | عرض الإيصال |
| receipt.share | Share on WhatsApp | شارك عبر واتساب |
| allergens.title | Allergens | مسبّبات الحساسية |
| allergens.confirmedOn | Confirmed by {restaurant} on {date} | أكّده {restaurant} بتاريخ {date} |
| allergens.notConfirmed | Not confirmed — ask staff | غير مؤكَّد — يُرجى سؤال فريق الخدمة |
| allergens.contains | Contains | يحتوي على |
| allergens.mayContain | May contain traces | قد يحتوي على آثار |
| allergens.notPresent | Not present (confirmed) | غير موجود (مؤكَّد) |
| chat.ask | Ask | اسأل |
| chat.placeholder | Ask about the menu… | اسأل عن القائمة… |
| offline.banner | You're offline — showing the saved menu. | أنت غير متّصل — نعرض القائمة المحفوظة. |

**Copy rules:**
- Simple Modern Standard Arabic in the UI; the assistant may use the diner's dialect.
- Sentence case. Active verbs. An action keeps the same name through its whole flow ("Send my order" → toast "Order sent").
- Errors say what happened and what to do next.

## 9. Accessibility checklist

- Tap targets ≥ 44×44 px.
- Visible focus ring (2 px `primary` with a 2 px offset).
- Sheets trap focus and return focus to the trigger on close.
- Every icon-only button has an accessible name in the current locale.
- Text size control (A / A+ / A++) in the menu header overflow, persisted per device.
- Live regions announce item status changes and the chat streaming completion.
- Colour contrast AA; allergen states never rely on colour alone.
- axe-core has zero serious or critical violations in Playwright for every screen in both `ar` and `en`.

## 10. Performance budgets (enforced in CI via Lighthouse CI on the seed data)

- **Diner `/t/[token]`:**
  - Lighthouse mobile performance ≥ 90
  - LCP < 2.0 s
  - CLS < 0.05
  - TBT < 200 ms
  - initial JS < 130 KB gzipped
- **Images:** the dish list uses 320 w AVIF/WebP with `loading="lazy"` after the first 6. The hero uses `fetchpriority="high"`.
- **Fonts:** at most 2 font files on first load (Arabic + Latin subsets of one variable family).
