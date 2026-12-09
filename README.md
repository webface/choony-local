# Choony Local

Describe an app in a sentence. Qwen4 interviews you, writes the app as an Alchemy domain model, and a checker tries to break its rules before you can use it. Everything runs on your own computer: no cloud, no API bill, nothing leaves the machine.

**Status: private R&D build (2026-12-09). Not published anywhere. No git remote.**

## What happens when you build

1. **Interview.** Qwen4 asks one question at a time, with a concrete case and its recommended answer first ("Ada already holds 2 bookings; when she books stand 2 for Tuesday, what happens?"). Each answer becomes a rule: a story (given / when / then) plus a sentence that must always hold. Answers about the app around the rules (who signs in, who runs it) are marked *setup* and need no story.
2. **Build.** Qwen4 writes `src/*.ts` (the Alchemy domain model), `test/*.story.test.ts` (one story per rule) and `ui/app.json` (screens). It can only write those files.
3. **Gates.** Every attempt runs, in a fresh container with no network, no keys, read-only, as user `nobody`:
   - **pure**: only the domain library and Effect are imported (a hint; the container is the protection)
   - **types**: TypeScript 7
   - **stories**: every rule from the interview has a passing story
   - **ui**: every screen reference matches the model
   - **proof**: Alchemy's `Verify.report` explores sequences of requests and tries to break each rule
4. **When the checker breaks a rule nobody decided,** that case comes back to you as the next question, in plain words. Your answer is added and the app is rebuilt with every earlier rule locked.
5. **Live app.** The built app runs on `http://127.0.0.1:89xx` with Choony's app page: lists, forms, sign-in (simulated locally), refusals explained with the rule that caused them, and a rulebook at `/rules`.

What "checked" means, and nothing stronger: the rule held in every sequence of up to 3 requests on up to 2 records of each kind, plus random longer sequences, within the budget, with nothing left unfinished. `proved` means a solver showed it for every case. It covers the app's rules, not its screens.

## Use it

```
./install.sh                     # once: packages, sandbox image, model check
./bin/choony-model               # if no Qwen4 server is running on :8114 yet
./bin/choony studio              # http://127.0.0.1:7788
./bin/choony build "A booking page for …"   # same thing from the terminal, recommended answers
./bin/choony doctor | list | open <id>
```

`studio/import.mjs <run.json> <run.log>` adds a build made with the engine's own CLI (`engine/runner/src/cli.mjs`) to the studio.

## Layout

- `engine/` is a copy of Choony's runner and app template (repo `proofbox`, branch `local-qwen`):
  - `runner/src/model.mjs`: `local/<name>` models go to an OpenAI-compatible server on this machine (plain http, 15-minute limit; fetch gives up after 300 s of a busy model)
  - `runner/src/build.mjs`: builder prompt, plus one local rule: the command that makes the first row of a list must also have a form
  - `template/`: Alchemy `2.0.0-beta.88` from npm (the pinned `pkg.alchemy.run` tarballs were removed upstream), Effect 4.2.1, vite 8.4.1
  - `preview/preview.ts`: runs a built app with Alchemy's in-memory store, the same routes as the Cloudflare Worker, and simulated sign-in
  - `Dockerfile`: the sandbox image `choony-local-engine:dev`
- `studio/`: `server.mjs` (projects, interview, build jobs, live events, previews) and `ui.html`
- `bin/`: `choony` CLI, `choony-model` (llama.cpp launcher)
- `data/`: projects, build folders, app previews (not in git)

## Model

Qwen4-35B-A3B (Apache 2.0), GGUF from `ggml-org/Qwen4-35B-A3B-GGUF`, served by llama.cpp `llama-server` with 4 parallel slots sharing one 262,144-token pool and `--reasoning-effort low`. The 8-bit file needs about 47 GB of memory under load. On this laptop (M1 Max, 64 GB) it writes about 35 tokens a second alone and 9 to 14 each with 4 at once.

Not yet verified: the installer's download step on a clean machine (`hf download …`), and the Q4 quant's build quality.

## Licences

Qwen4: Apache 2.0. Alchemy (`alchemy`, `@alchemy.run/*`): Apache 2.0. Choony's own code (engine runner, template server, studio): webfaCeMEdia's; no licence chosen yet. Choose one before anything is shared.
