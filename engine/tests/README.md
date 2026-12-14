# Engine tests

- `more.test.mts`: unit tests for `template/server/more.ts` (two-step codes against RFC 6238, discount
  codes, repeats, reminders, identity tokens, the screen-spec readers). Run: `node engine/tests/more.test.mts`.
- `studio-app/` and `studio-e2e.mts`: a test app that uses everything an app can do by itself (a clock in
  the rules, a scheduled action, reminders, cancel with refund, a waitlist follow-up, a weekly repeat, a
  monthly membership, invite-only sign-in, discount codes, two-step sign-in), and a script that drives
  its local preview over HTTP. To run it, give the app the engine's server files, start its preview,
  then the script:

      A=$(mktemp -d) && cp -R engine/tests/studio-app/* $A/ && mkdir -p $A/server $A/data
      cp engine/template/server/* $A/server/ 2>/dev/null; cp engine/preview/preview.ts $A/server/
      ln -s $PWD/engine/template/node_modules $A/node_modules
      node -e 'const fs=require("fs");const ui=JSON.parse(fs.readFileSync(process.argv[1]+"/ui/app.json"));fs.writeFileSync(process.argv[1]+"/server/rules.json",JSON.stringify({title:"Kiln Club",brief:"",rules:[],ui,assets:{},proof:[]}))' $A
      (cd $A && node server/pack.mjs && PORT=8931 PREVIEW_DATA=$A/data PREVIEW_OWNER=owner@kiln.test node server/preview.ts &)
      node engine/tests/studio-e2e.mts
- `workerd-e2e.mts` and `workerd-relay.mjs`: the same app on the real Worker (`server/Worker.ts`) under
  `alchemy dev` (workerd, its Durable Objects, KV and cron trigger, on this machine), with the relay
  standing in for Choony's hosted backend (checkout answers "paid" at once, refunds and emails are
  recorded). Put the app's secret in `.secret`, the app's `auth` in `server/rules.json` as
  `{ "project": "local-studio", "secret": <it>, "relay": "http://127.0.0.1:8940/app-mail", "owner": "owner@kiln.test", "wallet": true }`,
  start the relay and `npx alchemy dev --stage local`, then run the script from a fresh `.alchemy`
  state (the timer runs once per quarter hour, so a probe of the cron trigger uses up that period).
- `studio-native.test.contract` and `studio-native-seed.mjs`: the studio app exported with
  `engine/exact/translate.mjs`, driven on the iOS Simulator and macOS (`bun exact.mjs test ios
  behaviour.test.contract`): a member's ticket, an invite-only refusal, a discount code on a paid
  booking, an owner's weekly series and a check-in at the door. Start the preview on 8933 with
  `PREVIEW_OWNER=owner@kiln.test`, run the seed script, then the test from the exported app.
  `sh engine/tests/native.sh [ios|macos]` does all of that in a temporary folder.
- `passkey-browser.mjs`: passkeys in Chrome with a virtual authenticator (add from the account sheet,
  sign out, sign in with the passkey alone). Needs the studio preview on 8933 at `localhost` (an IP
  address cannot hold a passkey) and a folder with `playwright`.
- `theatre-app/` and `theatre-e2e.mts`: reserved seats (a seat map on a paid booking, one person per
  seat per show, seats off the map refused, the seat on the ticket). Start its preview like the studio
  app's, on 8934 with `PREVIEW_OWNER=owner@lantern.test`, then run the script.
