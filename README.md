# Choony

Describe an app in a sentence. A model interviews you about the cases you didn't think of, writes
the app as an [Alchemy](https://alchemy.run) domain model, and a prover tries every way to break
each rule before anyone can use it. When every rule holds, you get a live app, and one button
puts it on your own Cloudflare account, with your own email and payments.

**Status: private R&D build (2026-12-10). Not published. No licence chosen yet (see the end).**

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
| sign-in or emails | Resend key + sender address | Resend (links point at the app; fixed wording) |
| a shop, paid bookings, rentals | Stripe key (start with a test key) | Stripe Checkout on your account; webhook registered per app; refused actions refunded |
| photo or file uploads | R2 turned on in Cloudflare | an R2 bucket per app |
| roles | (nothing more) | KV |

Money goes straight to your Stripe account. Choony is not in the middle and takes nothing.
**Take it down** deletes everything the deploy made and the app's Stripe webhook.

Every key, where it goes and the least it needs: **[KEYS.md](KEYS.md)**. How the AI-written code
is kept away from them: **[SECURITY.md](SECURITY.md)**.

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

## Licences

Alchemy (`alchemy`, `@alchemy.run/*`): Apache 2.0. Qwen4: Apache 2.0. Choony's own code
(engine runner, template server, studio): webfaCeMEdia's; **no licence chosen yet. Choose one
before anything is shared.**
