// Writes KEYS.md from studio/settings.mjs (KEYS), so the document and the code cannot drift apart.
// node studio/write-keys-md.mjs
import fs from "node:fs";
import { keysMarkdown } from "./settings.mjs";
fs.writeFileSync(new URL("../KEYS.md", import.meta.url), `# Keys

Every credential Choony can use. Only the model is needed to start building; the rest are for
putting apps on the internet. Generated from \`studio/settings.mjs\` by \`node studio/write-keys-md.mjs\`.

**Where they are kept.** \`~/.choony/settings.json\` (file mode 600, folder 700), outside the project
folder so it is never committed. Per-app secrets (signing secret, Stripe webhook secret, Alchemy
state) are in \`~/.choony/apps/<id>.json\`, also mode 600. Set \`CHOONY_HOME\` to keep them elsewhere.
An environment variable always wins over the file.

**What the browser sees.** Only whether a key is set, where it came from, and its last four
characters. No route returns a key.

**What the AI-written code sees.** Nothing. Builds and deploy checks run in a container with no
keys (and no network, for builds). A deploy gets a placeholder Cloudflare token and a one-time
broker key; the app's own secrets are set on its Worker afterwards, by the studio, straight to
Cloudflare.

${keysMarkdown()}
## Old environment variables (still read)

\`CHOONY_MODEL=local/<name>\`, \`PROOFBOX_LOCAL_URL\`, \`PROOFBOX_LOCAL_KEY\`, \`CHOONY_LLM_KEYFILE\` (a file holding
the model server's key), \`CHOONY_OWNER\`, and \`~/.config/fal/key\` set up the same things as the wizard.
`);
console.log("KEYS.md written");
