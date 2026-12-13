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
