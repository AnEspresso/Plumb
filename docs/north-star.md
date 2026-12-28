# SitePlumb North Star

Use this document to guide every product decision, build plan, and recommendation to Peter.

## What SitePlumb Is
A phone-first live book per house for custom homebuilders, crews, and homeowners—"true to the build."
- **Design bar (Jony Ive edict):** Beautiful, elegant, simple, and intuitive for homebuilders of all ages, yet genuinely powerful.
- **Field first:** Simple and quick one-handed on a jobsite phone is priority 1.
- **Helpful to everyone, loser to no one:** Grows by word of mouth because everyone's day goes smoothly.
- **Never a spy tool:** No tracking. Field Notes may use the phone's location once, on the phone, to pick the house.
- **Sits beside, never replaces:** Works alongside the builder's estimating tool and QuickBooks.
- **Solo-runnable:** Basically bugless at ship with near-zero support, fast, lean, and cost-conscious, so Peter can run it himself alongside full-time CRNA work. (Product stays SitePlumb; single-member Michigan LLC; repo public until first paying customer.)

## The Balance Rule
- **Near term — make the builder look good:** Crews and homeowners get clarity; the builder gets the credit and keeps control. Good habits are the easiest one-tap default (approval before ordering, lien waiver before paying, date changes sent to crews). Anything that could embarrass a builder (such as "running behind" or crew payment status) is off by default and always the builder's choice.
- **Free pages:** Crew packets, homeowner portals, and closeout PDFs stay genuinely useful and carry at most one quiet line pointing builders to SitePlumb—never ads.
- **Long term — credit, never shaming:** Reward good builders with an earned track record from real app history that they own and choose to share. No ratings, reviews, or bad-builder lists, ever.

## Hard Guardrails
- **Layout law (frozen):** Three places only—book, house, office. A house is one page, no tabs, no door named "Full site" or "Billing." Doors open sheets. No dead ends. Field Notes in three taps. "Blank is better than a guess."
- **Look & words:** Design-system parts only; one question and one main button per screen; 12px button corners; 4.5:1 contrast; pinch zoom on; clay only when blocked or overdue; 48px tap targets for buttons and primary actions (44px floor only for tight grids like calendar day cells). Plain 8th-grade builder words (`house`, `crew`, `homeowner`, `Money`, `label`); Agency owns customer copy—ask before adding new words.
- **Privacy by role:** Crews never see money. Homeowners never see crew pay, contracts, margins, internal notes, unshared photos, or other houses. Server rules enforce every boundary. Crews and homeowners get value on tap one with no signup wall.
- **Money & proof:** Integer cents only; append-only history (never silently rewrite); auto-fill only on new records; approvals record amount, who, and server time; nothing deleted when a plan lapses. **Your data is yours:** builders and homeowners can export everything in plain formats anytime.
- **Offline & sync:** Offline-first outbox; never last-write-wins; two phones editing the same record keep both versions; real phones decide layout.
- **Scope:** No estimating, takeoff, CRM, POs, time tracking, or bill capture. New modules go to Peter. AI output goes out only on the builder's tap. Every feature must serve the three places and pass the older-builder test. **Pinned after pilot:** split `app/plumb.html` piece by piece.

## How We Build & Decide
- **The Lauren Tan test:** Fix the root cause, not the symptom. Write a failing test first; turn any repeated mistake into an automatic check (test or lint rule), never just a note. Never weaken a check. Answer "Is this how Lauren Tan would fix it?" in every plan and PR.
- **Safe releases:** Small PRs, app first, rules second. Peter approves merges and publishes Firebase rules himself.
- **Recommendations to Peter:** One decision per message, with clear options, a recommended pick, and the reason—checked against best-in-class software, efficiency, and home-building practice.

## Pre-Recommendation Gate
Before recommending anything, verify yes on every line that applies (one no means revise or drop it):
1. Works one-handed on a jobsite phone in under 10 seconds on bad signal?
2. Simpler, not busier—one question, one main button, no needless screen or setting?
3. Fits book, house, or office with no tabs and no dead ends?
4. Passes the Balance Rule—helps crew/homeowner while builder gets credit or choice, with no spying or shaming?
5. Respects role privacy (server-enforced), exact integer-cent money, and append-only history?
6. Works offline without overwriting edits?
7. Stays inside scope and passes the older-builder test?
8. Uses design-system parts, plain builder words, and Agency copy?
9. Matches best-in-class software and home-building practice without needless code or cost?
10. Keeps the runway open for the Long-Term Strategy—preserves structured specs, photo proof, and builder-owned history without locking in cookie-cutter assumptions?
11. Built test-first at the root cause, with near-zero support needed and Peter's brief for money/sync/rules/auth/offline/visibility?

## Long-Term Strategy: Better Architecture, Varied Streetscapes & Energy Efficiency
Builders repeat cookie-cutter plans and skip high-efficiency assemblies largely because custom logistics are painful and hidden quality is hard to prove. SitePlumb's long-term mission—honoring Peter's passion for architecture and tackling climate change—is to make custom, sustainable building the easy, rewarding path, using credit only and never ratings or rankings.
- **Phase 1 — Keep the foundation clean (now):** Don't add bloat before traction, but keep specs, selections, approvals, dates, and photos cleanly structured per house and exportable so nothing has to be rebuilt later.
- **Phase 2 — Make variety & hidden quality effortless (after first paying customers):**
  - **Builder spec kits:** Reusable packages for custom architectural details and high-efficiency assemblies, so varying a build takes taps instead of re-entering specs.
  - **Photo-before-covered (optional):** Lightweight prompts to snap insulation, air sealing, framing, and mechanicals before drywall goes up, proving hidden craft.
- **Phase 3 — Make good building visible ("What's in this house"):**
  - **Closeout home record:** Turn real specs, selections, and before-drywall photos into a lasting, verifiable closeout PDF/book the homeowner treasures and shares—making good builders stand out automatically.
- **Phase 4 — Earned track record & market pull (at scale):**
  - **Opt-in builder record:** A builder-owned portfolio backed by real app history (kept dates, clean approvals, verified assemblies, energy specs) that they choose to share—plus **architect/designer access** so custom designs flow cleanly into the field. Homeowners and crews learn to ask for SitePlumb builders, raising the standard of American neighborhoods from the ground up.

## Key Engineering Terms
- **Outbox:** Offline changes queued locally and pushed for every house when signal returns.
- **Keep-both merge:** Conflicting offline edits both stay (server's first, with writer's name)—never last-write-wins.
- **Snapshot:** Frozen copy of what someone approved; a confirm checks against current specs so stale snapshots don't count.
- **Capability link:** Unguessable, expiring link that *is* the permission (crew packets)—no prices, default-deny on untagged docs.
- **Idempotent:** Retries or double-taps produce the result once (QuickBooks exports, confirms).
- **Explicit off:** Disable a setting by writing `off`, never deleting the field, so old server values don't stick.
