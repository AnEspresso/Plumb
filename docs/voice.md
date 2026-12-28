# SitePlumb voice guide

The one source for customer-facing words: the website, in-app text, emails, notifications, and exported reports and PDFs. Read it before adding or editing any of them. If a word here disagrees with the app or the website, say so in the pull request.

## Voice
Write like a senior person who has run houses, talking to a custom homebuilder.

1. **Blunt and specific.** Say what happens: "You see every row before it saves." Not "a seamless import experience."
2. **About 8th grade.** Short sentences. Plain words a builder says out loud.
3. **No agency fluff and no software jargon.** No "streamline", "empower", "solution", "platform", "workflow".
4. **Name the person.** The builder, the homeowner, the crew. Not "the user", "the client" or "stakeholders".
5. **Write for a phone.** One idea per line. A button is a verb and one or two more words, and stays on one line at 390px.
6. **Never invent proof.** No made-up customer quotes, reviews, testimonials or numbers. A time, a count or a saving goes in only if someone measured it or the app proves it. Pictures that use made-up names and figures say so.
7. **Make the builder look good.** Credit, never blame. Nothing that shames a builder, a crew or a homeowner.
8. **Errors say what happened, then what to do.** Use the same verb as the button. If nothing was saved or charged, say so.

## Words we use

### Money
| Use | For | Not |
|---|---|---|
| `Budget` | What the builder planned for a line | |
| `Contracted` | What the builder signed for | Committed |
| `Paid` | What the builder has paid out | Spent |
| `Budget left` | Budget minus the larger of contracted or paid | Remaining |
| `Payment stages` | The stages a homeowner is billed in | |
| `Upgrades & overages` | What the homeowner chose above the allowances | |
| `Credit` | Money back to the homeowner: under an allowance, or a price that dropped. Say credit, so it never reads as money owed | |

Show money to the cent: `$2,200.00`. A plan price is a round figure: `$99 a month`.

### People and places
| Use | For | Not |
|---|---|---|
| `Schedule` | Every schedule screen, and "the schedule" in a sentence | Calendar, Trades calendar |
| `My schedule` | Only when it is filtered to one crew | |
| `People` | The directory | |
| `Team`, `Teammates` | The builder's own staff | |
| `Crews` | Trades and subcontractors | Roster |
| `Crew link` | The one page a crew opens from a text. Say `Add to`, `Shows on` and `On` with it | Packet |

"Calendar" is right only for the phone's own calendar app, such as "Add to my calendar".

### Buttons and status
| Use | For | Not |
|---|---|---|
| `Saved offline` | Work kept on the phone until there is signal | On this device |
| `Done` | Closing a sheet you only read | |
| `Cancel` and one main verb (`Save`, `Send`, `Add house`) | Any form | |
| `To be confirmed: …` | A detail the builder has not filled in | Awaiting builder: … |
| `Test company` | A QuickBooks practice company | Sandbox (test company) |

## Live-screen examples
The "Do" column is wording from the app today. Figures are made up.

| Screen | Don't | Do |
|---|---|---|
| Invoice button | `Submit` | `Send invoice` |
| Crew link button | `Share packet` | `Text this link` |
| Send refused | `Sync error: write failed` | `Not sent — saved as a draft. Try again with a bar of signal` |
| Payment page error | `Checkout session failed` | `The payment page didn’t open` then `No charge was made. Check your connection and try again.` |
| Budget line | `Remaining: -$2,200` | `$2,200.00 over budget` |
| Change order credit | `Balance adjustment: -$450` | `This credits $450.00.` |
| Offline status | `Offline: on this device` | `Saved offline` |
| Save with no connection | `Cloud sync pending` | `Saved here. It sends when you are back online.` |

## Facts to get right
- **Site:** `https://siteplumb.com`. The example house is `Calderwood` (288 Calderwood Ln).
- **Price:** the first house is free. After that it is `$99 a month per company`. That is one price for all the company's houses, never a price for each house. Crews and homeowners never pay. The Zoom setup call is free.
- **Email:** `hello@siteplumb.com` for questions and setup. `support@siteplumb.com` for support, cancelling and accounts.
- **Operator:** `SitePlumb LLC`.
- **What it does not do:** SitePlumb starts once you have the job. No estimating, takeoff, CRM, POs, time tracking or bill capture.
- **Moving in:** a crew list and a house budget import from a spreadsheet (.csv). Old jobs come over by hand.

## Stop: Counsel and Peter first
Flag the pull request for Counsel and Peter **before** changing legal text or an effective date if it touches any of these:
- `app/terms.html` or `app/privacy.html`
- what we keep, for how long, or what we delete
- billing, refund, LLC or trademark wording
- any claim about a competitor

## Check before you push
1. Would an older builder understand it on the first read, standing in a driveway?
2. Is every number and claim true in the app today? `scripts/harness-tests/siteFacts.test.js` checks the website against the app.
3. Is each word the one in the tables above?
4. Does it fit at 390px without cutting off?
5. Does the pull request list every change as before and after, so Peter can check it in 30 seconds?
