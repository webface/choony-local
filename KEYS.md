# Keys

Every credential Choony can use. Only the model is needed to start building; the rest are for
putting apps on the internet. Generated from `studio/settings.mjs` by `node studio/write-keys-md.mjs`.

**Where they are kept.** `~/.choony/settings.json` (file mode 600, folder 700), outside the project
folder so it is never committed. Per-app secrets (signing secret, Stripe webhook secret, Alchemy
state) are in `~/.choony/apps/<id>.json`, also mode 600. Set `CHOONY_HOME` to keep them elsewhere.
An environment variable always wins over the file.

**What the browser sees.** Only whether a key is set, where it came from, and its last four
characters. No route returns a key.

**What the AI-written code sees.** Nothing. Builds and deploy checks run in a container with no
keys (and no network, for builds). A deploy gets a placeholder Cloudflare token and a one-time
broker key; the app's own secrets are set on its Worker afterwards, by the studio, straight to
Cloudflare.

### Builder model API key

- **Setting:** `model.build.key` · environment: `CHOONY_BUILD_KEY` or `CHOONY_MODEL_KEY` · optional
- **Used by:** The studio process, for every call to the model that writes the app.
- **Sent to:** Only the builder model's URL you set.
- **Least it needs:** A key for that one provider. Set a spending limit on it there.
- **Where it never goes:** Never given to the sandbox, the built app, or the browser.
- **Revoke:** The provider's API-keys page.

### Interview model API key

- **Setting:** `model.interview.key` · environment: `CHOONY_INTERVIEW_KEY` or `CHOONY_MODEL_KEY` · optional
- **Used by:** The studio process, for the interview questions (only when the interview uses a different model).
- **Sent to:** Only the interview model's URL you set.
- **Least it needs:** A key for that one provider.
- **Where it never goes:** Never given to the sandbox, the built app, or the browser.
- **Revoke:** The provider's API-keys page.

### fal.ai key (logo and hero images)

- **Setting:** `images.falKey` · environment: `FAL_KEY` · optional
- **Used by:** The studio process, once per app, to draw its logo and hero image.
- **Sent to:** fal.run
- **Least it needs:** A fal key. Each app costs a few cents of images.
- **Where it never goes:** Never given to the sandbox or the built app; the images are stored in the app instead.
- **Revoke:** https://fal.ai/dashboard/keys

### Cloudflare API token

- **Setting:** `deploy.apiToken` · environment: `CLOUDFLARE_API_TOKEN` · optional
- **Used by:** The studio's deploy broker on your machine, and the studio when it sets an app's secrets.
- **Sent to:** api.cloudflare.com
- **Least it needs:** A custom token on one account: Workers Scripts Edit, Workers KV Storage Edit, Workers R2 Storage Edit, Account Settings Read. For your own domains, also Zone Read and Workers Routes Edit; for Cloudflare email, Email Sending Edit. Nothing else.
- **Where it never goes:** The deploy sandbox gets a placeholder and a one-time broker key that only works for that app's own resources (proofbox-*-<stage>) for 15 minutes.
- **Revoke:** https://dash.cloudflare.com/profile/api-tokens

### Cloudflare account ID

- **Setting:** `deploy.accountId` · environment: `CLOUDFLARE_ACCOUNT_ID` · optional
- **Used by:** The deploy broker and the deploy sandbox.
- **Sent to:** api.cloudflare.com
- **Least it needs:** Not a secret; it says which account to deploy into.
- **Revoke:** -

### Cloudflare Registrar token (buy and add domains)

- **Setting:** `domains.apiToken` · environment: `CLOUDFLARE_REGISTRAR_TOKEN` · optional
- **Used by:** The studio, when you search for, buy or add a domain in Settings → Domains. Empty: the deploy token is used, if it has these permissions.
- **Sent to:** api.cloudflare.com
- **Least it needs:** A custom token on the same account: Registrar · Edit (search, check, register), Zone · Read (list your domains), Zone · Edit (only to add a domain you own elsewhere). Purchases go on the account's default card.
- **Where it never goes:** Never given to the deploy sandbox, a built app or the browser. Choony never buys without the domain name typed back, a price under your cap, and a fresh availability check.
- **Revoke:** https://dash.cloudflare.com/profile/api-tokens

### Resend API key (only if you send email through Resend instead of Cloudflare)

- **Setting:** `email.resendKey` · environment: `RESEND_API_KEY` · optional
- **Used by:** Each deployed app that has sign-in or sends emails, as a Cloudflare secret on that app's Worker.
- **Sent to:** api.resend.com
- **Least it needs:** A Resend key with Sending access only, limited to your sending domain.
- **Where it never goes:** Set on the Worker by the studio after deploy, straight to Cloudflare. Never in the app's code, the sandbox, or the browser.
- **Revoke:** https://resend.com/api-keys

### Sender address

- **Setting:** `email.from` · environment: `CHOONY_MAIL_FROM` · optional
- **Used by:** Deployed apps, as the From address.
- **Sent to:** api.resend.com
- **Least it needs:** An address on a domain you verified in Resend.
- **Revoke:** -

### Stripe secret key (shop and paid actions)

- **Setting:** `payments.stripeKey` · environment: `STRIPE_SECRET_KEY` · optional
- **Used by:** Each deployed app with prices, as a Cloudflare secret on its Worker (checkout and refunds), and the studio once per app (to create its webhook).
- **Sent to:** api.stripe.com
- **Least it needs:** Best: a restricted key (rk_) with Checkout Sessions Write, Refunds Write, Webhook Endpoints Write, Payment Intents Read. Start with a test key (sk_test_ / rk_test_).
- **Where it never goes:** Set on the Worker by the studio after deploy, straight to Cloudflare. Never in the app's code, the sandbox, or the browser.
- **Revoke:** https://dashboard.stripe.com/apikeys

### Stripe webhook signing secret (one per app)

- **Setting:** `payments.webhookSecret` · made by Choony · optional
- **Used by:** The deployed app, to check that a 'paid' message really came from Stripe before it runs the paid action.
- **Sent to:** Nowhere; it is only compared.
- **Least it needs:** Made by Stripe when the studio registers the app's webhook; stored in that app's record and as a Worker secret.
- **Revoke:** Delete the endpoint in Stripe → Developers → Webhooks.

### App signing secret (one per app)

- **Setting:** `app.secret` · made by Choony
- **Used by:** The deployed app, to sign its sign-in links and session cookies.
- **Sent to:** Nowhere.
- **Least it needs:** Random, 48 bytes, made by the studio per app.
- **Revoke:** Deploy again with a new one (everyone is signed out).

## Old environment variables (still read)

`CHOONY_MODEL=local/<name>`, `PROOFBOX_LOCAL_URL`, `PROOFBOX_LOCAL_KEY`, `CHOONY_LLM_KEYFILE` (a file holding
the model server's key), `CHOONY_OWNER`, and `~/.config/fal/key` set up the same things as the wizard.
