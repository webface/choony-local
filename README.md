# Choony

Describe an app in a sentence. A model interviews you about the cases you didn't think of, writes
the app as an [Alchemy](https://alchemy.run) domain model, and a prover tries to break each rule
before anyone can use it: a solver proves a rule for every case where it can, and every other rule
is checked against every sequence of up to 3 requests. When every rule holds, you get a live app,
and one button puts it on your own Cloudflare account, with your own email and payments.

Free and open source ([Apache 2.0](LICENSE)). Run it on your own machine with any model, including
one running locally.

**Don't want to run it yourself?** [choony.app](https://choony.app) is the hosted version of the
same engine: nothing to install, no keys, the model included, apps at `your-app.choony.app` with
sign-in, email and card payments set up for you.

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
- **What's running.** The header shows how many apps are running; stop them there. An app nobody has used for 30 minutes stops by itself (`CHOONY_IDLE_MINUTES`), and opening it starts it again.

## From the terminal

```
./bin/choony doctor                          # model, Docker, sandbox image
./bin/choony build "A booking page for …"    # interview with the recommended answers, build, preview
./bin/choony list | open <id>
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
