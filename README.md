# Choony

**Describe the app. Choony builds it, then tries to break it.**

[Live: choony.app](https://choony.app) · [Open-source page](https://choony.app/open-source) · Example apps:
[pottery studio](https://riverside-pottery-studio.choony.app) ·
[tool co-op](https://elm-street-tool-co-op.choony.app) ·
[purchase approvals](https://office-purchase-desk.choony.app)

![The Choony studio: projects on the left, the prover console on the right](docs/screens/studio-home.jpg)

Describe an app in a sentence. A model interviews you about the cases you didn't think of, writes
the app as an [Alchemy](https://alchemy.run) domain model, and a prover tries to break each rule
before anyone can use it: a solver proves a rule for every case where it can, and every other rule
is checked against every sequence of up to 3 requests. When every rule holds, you get a live app,
and one button puts it on your Cloudflare account, with your email and payments.

Bookings, rentals, approvals with roles, member credits, sign-ups with limits, small shops: the
kinds of app where one wrong request costs someone money or a place.

Free and open source ([Apache 2.0](LICENSE)). Run it on your machine with any model, including one
running locally.

**Don't want to run it yourself?** [choony.app](https://choony.app) is the hosted version of the
same engine: nothing to install, no keys, the model included, apps at `your-app.choony.app` with
sign-in, email and card payments set up for you.

## Built and attacked

Nine apps were built from short briefs with Qwen4 running on a laptop (no model bill), then attacked
with scripts: acting for someone else, paying the wrong amount, reading lists that aren't yours,
ten requests racing for the last spot. Measured 10 December 2026.

| App | Attack steps that ended the way the rules say | Rules proved for every case |
|---|---|---|
| Purchase approvals with three roles | 49 / 49 | 7 of 8 |
| Member credits and transfers | 36 / 36 | 13 of 15 |
| Paid pottery bookings | 31 / 31 | 9 of 11 |
| Tool rental, priced per day | 30 / 30 | 0 of 8 (all checked) |
| Food bank pickups with a weekly limit | 29 / 29 | 0 of 7 (all checked) |
| A shop with a basket | 24 / 24 | 16 of 17 |
| Camp sign-ups with sibling prices | 24 / 24 | 0 of 6 (all checked) |
| Potluck, one dish per course | 23 / 23 | 12 of 14 |
| Bike repair stand bookings | 12 / 12 | 4 of 5 |

The attack specs are in [`attacks/`](attacks); run one with `node studio/attack.mjs`.

## What it looks like

| A build: gates, rules and the model's log | A generated shop |
|---|---|
| ![A finished build in the studio: five gates passed and every rule's standing](docs/screens/studio-build.jpg) | ![Corner Market, a generated shop with a basket](docs/screens/app-market.jpg) |
| **Every app carries its rulebook** | **On a phone** |
| ![The rulebook of a generated approvals app](docs/screens/app-rules.jpg) | ![Corner Market on a phone](docs/screens/app-market-phone.jpg) |
| **Live on choony.app: a pottery studio** | **Live on choony.app: a tool co-op** |
| ![A hosted booking app on choony.app](docs/screens/hosted-pottery.jpg) | ![A hosted rental app on choony.app](docs/screens/hosted-rental.jpg) |

## Start

```
./install.sh            # once: packages and the sandbox image (needs Node 22+ and Docker)
./bin/choony studio     # http://127.0.0.1:7788 — the first visit opens the setup wizard
```

The wizard asks for one thing: **which model builds your apps.** Anything that speaks the
OpenAI chat-completions API works:

| Free, private (your machine) | Hosted (an API key) |
|---|---|
| llama.cpp (`./bin/choony-model` starts Qwen4-35B-A3B), Ollama, LM Studio, vLLM, LiteLLM | OpenRouter, OpenAI, Anthropic, Google Gemini, DeepSeek, Groq, Mistral, Together, or any compatible URL |

Press **Test it** to check the model can call tools (every build needs that). You can use a
cheaper model for the interview and a stronger one for building. The rest of the wizard is
optional and only needed to deploy.

## What happens when you build

1. **Interview.** One question at a time, each with a concrete case and a recommended answer.
   Every answer becomes a rule: a story (given / when / then) and a sentence that must always hold.
2. **Build.** The model writes `src/*.ts` (the domain model), `test/*.story.test.ts` (a story per
   rule) and `ui/app.json` (the screens). It can only write those files.
3. **Gates**, in a fresh container with no network and no keys, as user `nobody`:
   **pure** (only the domain library is imported), **types** (TypeScript 7), **stories** (every
   rule has a passing story), **ui** (every screen matches the model), **proof** (Alchemy's
   verifier explores sequences of requests and tries to break each rule).
4. **When the prover breaks a rule nobody decided,** that case comes back to you as the next
   question. Your answer is added and the app is rebuilt with every earlier rule locked.
5. **Live app** on `http://127.0.0.1:89xx`: lists, forms, sign-in (simulated locally), pretend
   payments, refusals explained with the rule that caused them, and its rulebook at `/rules`.

*Checked* means the rule held in every sequence of up to 3 requests on up to 2 records of each
kind, plus random longer sequences. *Proved* means a solver showed it for every case. Both cover
the app's rules, not its screens.

## Deploy, on your own accounts

From an app's page, **Deploy** puts it on your Cloudflare account as a Worker with Durable Objects
(one per record). Every gate runs again first. What the app uses decides what Settings needs:

| The app has | Needs | Runs on |
|---|---|---|
| anything | Cloudflare account ID + API token | Workers, Durable Objects, a workflow, KV |
| sign-in or emails | a sender address on your Cloudflare domain (or a Resend key) | Cloudflare Email Sending from the app's own Worker, no key (needs Workers Paid); or Resend. Links point at the app; fixed wording |
| a shop, paid bookings, rentals | Stripe key (start with a test key) | Stripe Checkout on your account; webhook registered per app; refused actions refunded |
| photo or file uploads | R2 turned on in Cloudflare | an R2 bucket per app |
| roles | (nothing more) | KV |

Money goes straight to your Stripe account. Choony is not in the middle and takes nothing.
**Take it down** deletes everything the deploy made and the app's Stripe webhook.

Every key, where it goes and the least it needs: **[KEYS.md](KEYS.md)**. How the AI-written code
is kept away from them: **[SECURITY.md](SECURITY.md)**.

## After it's built

- **Change it.** Describe a change in a sentence on the app's page. Every rule the app has now stays locked (unless you say the change replaces one), every gate runs again, and the current version stays up until the new one passes. The last five versions are kept; **Go back** restores the previous one.
- **Its data stays.** On this computer each app keeps a journal of every action and replays it when it starts, so a restart or a new version keeps the records. Anything a new version can't take is listed on the app's page.
- **Back office.** Every app with sign-in gets a Back office screen for its owner: orders and payments, refunds, and every record as a table you can download as CSV.
- **Shops.** A priced list action with `"cart": true` gets **Add to basket**, a basket with quantities, and one Stripe Checkout for everything. An item that can't be filled at payment time is refunded on its own; the owner gets one order email with the shipping address.
- **Look and brand.** Change the name, tagline, colour and look; upload a logo or top picture, or make one from a prompt (✨ improves a rough idea into a good prompt). No rebuild needed.
- **An address for every app.** Set "Domain for new apps" in Settings → Domains and each deploy gets `its-name.yourdomain.com` automatically (names already used by another Worker or DNS record are skipped). Without it, apps live at `…workers.dev`.
- **Prices that depend on the person.** A price can be read from another list (a sibling or member price), and the screen check refuses a label that promises a price the app never charges.
- **Your own domain.** Settings → Domains is a wizard for putting apps on your own domain, using your own Cloudflare account:
  - **Token:** a Cloudflare token with Registrar · Edit, Zone · Read and Zone · Edit, or the deploy token if you add those to it. The Test button checks a made-up name, which is free.
  - **Two dashboard steps only you can do, once:** a card on the account, and a default registrant contact plus the Domain Registration Agreement under Domains › Registrations.
  - **Your limits:** the most you'll pay a year (a name above it, to buy *or* to renew, is never offered; premium names never are) and auto-renew (off by default).
  - **Find and buy:** search a name, see Cloudflare's at-cost price for the first year and each year after, and press Buy. You type the domain name back to confirm; the studio checks it live again, enforces your limit, then registers it on your account's card. Registrations can't be refunded. Some endings (for example .io) can't be bought by API yet; the page says so.
  - **Already own one elsewhere:** add it, and Cloudflare gives you two nameservers to set at your current registrar. The domain stays registered there.
  - **Connect:** any active domain (or a subdomain like shop.yourdomain.com) can be put on any deployed app, from the Domains list or the app's own Deploy box. The deploy token needs Workers Routes · Edit for this.
  - **What Choony never does:** renew, transfer or delete a domain. Those stay on your Cloudflare dashboard.
- **Time, and acting by itself.** A rule can depend on the time ("bookings close two hours before", "free cancellation until a day before"): the server fills a field marked `"now": true`, so nobody can send an earlier time, and the prover checks the rule for every time. A `"schedule"` runs a command every quarter hour, hour or day (once per row as each row comes due), through a Cloudflare cron trigger that Alchemy attaches to the app's Worker. A `"remind"` on a booking emails the person a set time before.
- **Cancelling, waitlists and repeats.** `"cancels"` with `"refund": true` refunds the payment for the booking being cancelled (one line of a basket on its own). `"then"` runs a follow-up for the first matching row of a list, such as seating the first person waiting, and emails them. `"repeat"` on an owner's form makes a weekly or daily series in one go.
- **Memberships.** A price with `"every": "month"` or `"year"` is billed until the person cancels it on Stripe's page (Account in the app); `"ends"` runs a command when it stops and `"renews"` at each renewal, such as adding a month's credits.
- **Discount codes, invites and two-step sign-in.** The owner makes discount codes in the back office (percent or amount, a use limit, an end date); a code can make something free. `"invite": true` lets in only the emails the owner adds (and the staff with a role). Anyone can turn on two-step sign-in with an authenticator app, and the owner can require it for staff actions. Hosted apps on choony.app can also offer Sign in with Google and Apple; the phone app checks Sign in with Apple against its own bundle id.
- **What's running.** The header shows how many apps are running; stop them there. An app nobody has used for 30 minutes stops by itself (`CHOONY_IDLE_MINUTES`), and opening it starts it again.

## Native apps (iPhone, iPad, Mac)

A finished app can also be exported as a native app built with [Exact](https://github.com/expo/exact),
Expo's agent-native framework (a preview: pre-1.0, built from a checkout). Press **Export the native
app** on the app's page, or run `./bin/choony exact <id>`.

- **Same app, native controls.** The screens, rules, sign-in and payments come from the app's
  server while it runs, so a change made here reaches the native app without a new build (unless it
  adds or removes a screen). Each platform uses its native controls: UIKit on iPhone and iPad, AppKit
  on the Mac, plus a web build.
- **Sign-in** is an eight-character code by email (a native app cannot take the web link's cookie).
  The session is the same signed value the web cookie carries, sent as a bearer token.
- **Payments** open Stripe Checkout in Safari's sheet, with Apple Pay where Stripe offers it, as
  Apple's guideline 3.1.3(e) requires for physical goods and services used outside the app. A price
  marked `"iap": "<product id>"` (something unlocked inside the app, guideline 3.1.1) is sold through
  the App Store instead; the app's server checks each purchase's Apple signature and runs the action
  once per transaction.
- **Checked** with Exact's compiler and the export's smoke tests (they only sign in and read).
- **Continue in Expo:** each export carries Expo Build's files, a 1024 px icon and a README for
  building and submitting to the App Store and Google Play on your own accounts.
- **Needs** a checkout of github.com/expo/exact (`EXACT`, default `~/PROJECTS/tools/exact`) after
  its `bun install` and `bun scripts/exact.mjs setup`. iPhone and Mac builds need Xcode 27 or later.

Tested on three built apps (approvals with roles, a tool library priced by the day, a pottery studio
with passes): the same 20 behaviour and smoke tests pass on the web, on macOS and on the iOS 27
Simulator.

## From the terminal

```
./bin/choony doctor                          # model, Docker, sandbox image
./bin/choony build "A booking page for …"    # interview with the recommended answers, build, preview
./bin/choony list | open <id>
./bin/choony exact <id> [--tests]           # the native app (iPhone, iPad, Mac) as an Exact project
```

Settings can also come from the environment (see `.env.example`); an environment variable wins
over the wizard.

## Layout

- `studio/`: `server.mjs` (projects, interview, builds, live events, previews), `ui.html`,
  `settings.mjs` (settings and the list of every key), `checks.mjs` (the wizard's tests),
  `deploy.mjs` (deploy and take down)
- `engine/runner/src/`: `model.mjs` (one client for any OpenAI-compatible server), `build.mjs`
  (builder prompt and loop), `gates.mjs`, `sandboxed.mjs` (containers), `broker.mjs` (the deploy
  broker that holds the Cloudflare token)
- `engine/template/`: the app template. `server/Worker.ts` serves a deployed app;
  `server/own.ts` sends its email and takes its payments on your keys; `server/page.html` is the
  app's page. Alchemy `2.0.0-beta.88`, Effect 4.2.1.
- `engine/preview/preview.ts`: runs a built app locally with Alchemy's in-memory store
- `engine/exact/`: the native export. `translate.mjs` writes the Exact project, `kit/` is the fixed
  screen kit and client runtime it uses, `check.mjs` checks it with Exact's tools
- `engine/Dockerfile`: the sandbox image `choony-local-engine:dev`
- `data/`: projects, builds and previews (not in git). `~/.choony/`: settings and per-app secrets.

## Licence

Choony is open source under the [Apache License 2.0](LICENSE). Use it, change it, build
things with it, sell what you build with it.

The name "Choony" and its logo are trademarks of webfaCeMEdia and are not covered by the
licence ([NOTICE](NOTICE)): say your project is based on Choony, but give a fork or a hosted
service its own name.

Parts made by others keep their own licences: Alchemy (`alchemy`, `@alchemy.run/*`) Apache 2.0,
Effect MIT, Qwen4 Apache 2.0, the bundled fonts SIL Open Font License 1.1
([engine/template/server/fonts/LICENSE.md](engine/template/server/fonts/LICENSE.md)).
