# Security

Choony runs code that a language model wrote, and it can hold keys to your model provider,
Cloudflare, Resend and Stripe. This page says how those two are kept apart, and what is not
protected.

## The model's code never meets your keys

| Where AI-written code runs | Network | Keys it can reach |
|---|---|---|
| Build gates (types, stories, proof) | none | none |
| Local preview of an app | localhost port only | none (sign-in is simulated, payments are pretend) |
| Local run on workerd (`alchemy dev`) | localhost port only | a throwaway signing secret made per studio run |
| Deploy check and deploy | yes (to reach the broker) | a placeholder Cloudflare token and a one-time broker key |
| The deployed app on Cloudflare | yes | its own secrets only: signing secret, Resend key, Stripe key, its webhook secret |

Every container runs as user `nobody`, read-only where possible, with all Linux capabilities
dropped, `no-new-privileges`, and memory and process limits.

**The deploy broker.** The real Cloudflare token stays in the studio process. A deploy container
gets a key that works for 15 minutes, for one app, through a small proxy on your computer. The
proxy forwards only calls that read account basics or touch that app's own resources: Workers,
workflows, R2 buckets and KV namespaces named `proofbox-<kind>-<app>-…`. Everything else in your
account (other Workers, other buckets, DNS, billing) is refused. `engine/runner/src/broker.mjs`.

**App secrets.** After a deploy the studio sets each app's secrets on its Worker with the
Cloudflare API, from your computer. They are never in the app's code, its `rules.json`, the
sandbox, or the browser. Cloudflare keeps them across later deploys.

**Before anything is deployed,** every gate runs again on the exact files being shipped. A green
result from earlier does not count. An app that fails a gate is not deployed.

## What a deployed app does with money and email

- **Prices are the app's, never the page's.** A priced action's amount comes from the app's
  screens or from the row being bought, read on the server. The page cannot change it.
- **The action runs after Stripe says it was paid,** in a webhook checked with that app's own
  signing secret, with a ten-minute window. Each Stripe event is handled once.
- **A refused action is refunded** at once (for example, the last item sold a second earlier),
  and the owner is emailed. If the refund fails, the owner is emailed to refund by hand.
- **Emails have fixed wording** and every link points at the app's own address. An app cannot
  send arbitrary mail. Sign-in links: 4 per address per 10 minutes and 200 per hour per app
  (approximate: counted on Workers KV).

## The studio itself

- Listens on `127.0.0.1` only.
- Refuses any request whose `Host` is not this machine (stops DNS rebinding).
- Refuses any change that is not JSON from its own page. Another website cannot send JSON
  without asking first, and the studio never says yes.
- Has no login. Anyone with an account on your computer can use it. Do not run it on a shared
  machine or expose its port.
- Settings live in `~/.choony` (folder 700, files 600).

## Not protected

- **The model provider sees your briefs and the app's code.** Pick a local model, or a provider
  whose data terms you accept.
- **A wrong rule is still wrong.** The proof shows the app keeps the rules from the interview.
  It does not show those rules are what you meant, and it does not cover the screens.
- **During a deploy,** the app's own code could use its 15-minute broker key on that app's own
  resources. It cannot reach anything else.
- **Rate limits on KV are approximate,** because KV is eventually consistent.
- **Stripe webhook retries.** If the app does not answer, Stripe sends the event again; the app
  keeps a status per payment so an action is not run twice. A crash at exactly the wrong moment
  could leave a payment marked "running": check Stripe for paid sessions without an order.

## Reporting a problem

Please do not open a public issue for a security problem. Write to the maintainers privately
(address to be added before release).
