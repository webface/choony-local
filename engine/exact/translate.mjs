#!/usr/bin/env node
// Turns a built Choony app into an Exact project: native iPhone, iPad and Mac apps (and a web build)
// over the same server. Deterministic, no model: the screens are drawn by a fixed kit (kit/) from the
// app's own manifest at run time; only the tabs, routes, brand colours and smoke tests come from here.
//
//   node engine/exact/translate.mjs --app <built app dir> --api <https://name.choony.app> --out <dir> [--exact <checkout>]
//
// <built app dir> holds ui/app.json and server/rules.json (a Studio build, data/apps/<id>/<ts>).
// <checkout> is a clone of github.com/expo/exact (default $EXACT, then ~/PROJECTS/tools/exact).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "kit");
const SCAFFOLD = path.join(path.dirname(fileURLToPath(import.meta.url)), "scaffold");

// Same as kit/choony.ts routeOf/pathOf: the runtime and the routes must agree.
export const routeOf = (id) => "r_" + String(id).replace(/[^A-Za-z0-9]/g, "_");
export const pathOf = (id, first) => (first ? "" : "/" + String(id).toLowerCase().replace(/[^a-z0-9]+/g, "-"));
const slugOf = (s) => String(s || "app").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
const q = (s) => JSON.stringify(String(s));
// What other people see for a signed-in person: as server/auth.ts handleOf (name plus four digits).
export const handleOf = (email, name) => { const h = createHash("sha256").update(email).digest(); return `${name} (${String(((h[0] << 8) | h[1]) % 10000).padStart(4, "0")})`; };

const ICONS = { person: "person", ticket: "bookmark", door: "checkmark", calendar: "calendar", users: "people", box: "package", tool: "settings", book: "book", cart: "cart", star: "star", home: "home", list: "list", plus: "add", chat: "messages", heart: "heart", clock: "timer", shield: "lock" };
const hex = (s) => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
const mix = (h, w, t) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - t) + parseInt(w.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");

// A live app's spec, from its own public /manifest.json (screens, rules, title) and logo, laid out as a
// built app folder (ui/app.json + server/rules.json), so any live Choony app can be exported by address.
export async function appFromLive(api, dir) {
  const m = await (await fetch(`${api}/manifest.json`)).json();
  if (!m?.ui?.screens?.length) throw new Error(`${api} has no screens in its manifest`);
  const assets = {};
  if (m.assets?.logo) {
    const r = await fetch(new URL(m.assets.logo, api));
    if (r.ok) assets.logo = `data:${r.headers.get("content-type") || "image/svg+xml"};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
  }
  // The hero is read from the server at run time; marking it present gives the smoke tests their cover steps.
  if (m.assets?.hero) assets.hero = "live";
  fs.mkdirSync(path.join(dir, "ui"), { recursive: true }); fs.mkdirSync(path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "ui/app.json"), JSON.stringify(m.ui));
  // The sign-ins and notifications the app's owner turned on travel with it, so the phone app offers the same.
  const auth = { oauth: Array.isArray(m.signInWith) ? m.signInWith : [], push: m.nativePush === true };
  fs.writeFileSync(path.join(dir, "server/rules.json"), JSON.stringify({ title: m.title, brief: m.brief ?? "", rules: m.rules ?? [], ui: m.ui, assets, auth }));
  return dir;
}

export function readApp(dir) {
  const rules = JSON.parse(fs.readFileSync(path.join(dir, "server/rules.json"), "utf8"));
  const ui = rules.ui ?? JSON.parse(fs.readFileSync(path.join(dir, "ui/app.json"), "utf8"));
  if (!ui?.screens?.length) throw new Error("this build has no screens (ui/app.json)");
  return { rules, ui, title: String(rules.title || ui.brand?.name || "App") };
}

function expand(tmpl, parts, withIap = false, withSiw = false, withPush = false) {
  return tmpl.split("\n").flatMap((line) => {
    if (line.startsWith("#PUSH")) return withPush ? [line.replace(/^#PUSH ?/, "")] : [];
    if (line.startsWith("#IAP")) return withIap ? [line.replace(/^#IAP ?/, "")] : [];
    if (line.startsWith("#SIW")) return withSiw ? [line.replace(/^#SIW ?/, "")] : [];
    const m = /^#(ROW|FORM|FIELDS) (\d+)$/.exec(line);
    if (!m) return [line];
    const pad = " ".repeat(Number(m[2]));
    // In a sheet the bar already carries the form's title, so its section has no header of its own.
    const bare = parts.fields.replace(/^section\n  header\n    text form\.title\n/, "section\n");
    const body = m[1] === "ROW" ? parts.row : m[1] === "FIELDS" ? bare : parts.fields + "\n" + parts.submit;
    return body.trimEnd().split("\n").map((l) => (l ? pad + l : l));
  }).join("\n");
}

// Screens the app's server adds by itself: tickets for people who booked, check-in for the door.
// The person's own Account tab (name, notifications, sign out) comes last on apps with sign-in.
export const extraScreens = (ui) => [...(ui?.tickets ? [{ id: "__tickets", icon: "ticket", key: "tabTickets" }, { id: "__door", icon: "door", key: "tabDoor" }] : []), ...(ui?.signIn ? [{ id: "__account", icon: "person", key: "account" }] : [])];
export function contractFor(app, web) {
  const { ui, title } = app, screens = [...ui.screens, ...extraScreens(ui)];
  const routes = screens.map((s, i) => {
    const r = routeOf(s.id), p = pathOf(s.id, i === 0);
    return [`  tab ${r} ${q(p || "/")}`, `    do_${r} ${q(`${p}/do/:key`)}`].join("\n");
  }).join("\n");
  const tabs = screens.map((s) => {
    const r = routeOf(s.id);
    return [`          button role="tab" aria-controls=${q(`panel-${r}`)} aria-selected=(nav.tab == ${q(r)}) press=pick(${q(r)}) testId=${q(`tab-${r}`)} flex=1`,
      `            image ${q(`symbol:${ICONS[s.icon] || "list"}`)}`,
      s.key ? `            text t(${q(s.key)})` : `            text ${q(s.title || s.id)}`].join("\n");
  }).join("\n");
  // The brand: its accent, lighter in dark mode so it keeps its contrast.
  const b = ui.brand || {}, attrs = [];
  if (hex(b.accent)) attrs.push(`accent-color="light-dark(${b.accent}, ${mix(b.accent, "#ffffff", 0.35)})"`);
  // The app opens in the brand's look (dark for a dark brand); the person can change it on the account page.
  const look = b.theme?.base === "dark" || (b.theme?.look === "night" && b.theme?.base !== "light") ? "dark" : "light";
  const parts = { row: fs.readFileSync(path.join(KIT, "row.part"), "utf8"), fields: fs.readFileSync(path.join(KIT, "fields.part"), "utf8"), submit: fs.readFileSync(path.join(KIT, "submit.part"), "utf8") };
  return expand(fs.readFileSync(path.join(KIT, "app.contract.tmpl"), "utf8"), parts, iapOf(ui).size > 0, siwOf(app).length > 0, pushOf(app))
    .replace("__TITLE__", title.replace(/[\r\n]/g, " ")).replace("__ROUTES__", routes).replace("__TABS__", tabs)
    .replace("__WEB__", web).replace("__LOOK__", look).replace("__MAIN_ATTRS__", attrs.length ? "\n      " + attrs.join(" ") : "");
}

// Actions sold through the App Store in the native app (a price with "iap": "<product id>").
export function iapOf(ui) {
  const out = new Map();
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) for (const x of [sec, ...(sec?.actions ?? [])])
    if (typeof x?.command === "string" && typeof x?.price?.iap === "string") out.set(x.command, { id: x.price.iap, amount: Number(x.price.amount) || 0, currency: String(x.price.currency || "cad").toUpperCase(), label: String(x.label || x.title || x.submit || x.command) });
  return out;
}

// Sign-ins Choony offers this app besides email (stamped into its rules at ship: auth.oauth).
// Notifications in the iPhone and Mac app: the owner turned them on for this app (Choony's backend sends them
// with Choony's push key). Android needs Firebase first, so its release build is not asked for them.
export const pushOf = (app) => app?.rules?.auth?.push === true;
export const siwOf = (app) => (Array.isArray(app?.rules?.auth?.oauth) ? app.rules.auth.oauth : Array.isArray(app?.signInWith) ? app.signInWith : []).filter((x) => x === "apple" || x === "google");
export function dataModuleFor(api, withIap = false, siw = [], bundleId = "", push = false) {
  return `// Generated by choony-local engine/exact/translate.mjs. The app's server: every screen, rule and row comes from it.
import type { Answer } from './app.contract.d.ts';
import { makeAnswer } from './choony.ts';
${withIap ? "import { unfinishedPurchases, consume } from '@exact/purchases';\n" : ""}${siw.length ? "import { credentials } from '@exact/passkeys';\n" : ""}
export const API = ${q(api)};
export const grants = \`net.fetch \${API}\\nsecret.keep session\\nsecret.keep pending\\nfs.read app:/tmp/picked${push ? "\\ndevice.notifications purpose.notifications\\ndevice.push\\nsecret.keep push-token" : ""}${withIap ? "\\nsecret.keep iap" : ""}${siw.includes("apple") ? `\\nauth.apple ${bundleId}` : ""}${siw.includes("google") ? `\\nauth.session \${API}\\nauth.session https://choony.app\\nauth.session https://proofbox.webface.cloud\\nauth.callback ${bundleId}:/oauth` : ""}\`;
const run = makeAnswer(API, ${withIap ? "{ unfinishedPurchases, consume }" : "undefined"}${siw.length ? `, { credentials, bundleId: ${q(bundleId)}, openAuthSession: (u: string, o: any) => openAuthSession(u, o), authCallback: () => authCallback() }` : ""});
export const answer: Answer = (source, args, store, storage) => run(source, args as any, store, storage) as any;
`;
}

// Smoke tests every app gets: it loads, each tab opens, and (on the preview, where codes are simulated) sign-in works.
export function testsFor(app) {
  const { ui } = app, screens = ui.screens;
  const hero = (screens[0].sections || []).findIndex((x) => x.type === "hero");
  // A fresh store sees the cover first (when the app has a cover photo), then, for an app with sign-in,
  // the sign-in page: nothing of the app shows until the person is signed in.
  const cover = !!app.rules.assets?.hero;
  const past = cover ? [`  expect tree has "cover-headline"`, `  tap "cover-start"`, `  clock settle`] : [];
  const signIn = ui.signIn ? [`  type "signin-email" "tester@example.test"`, `  type "signin-name" "Tester"`, `  tap "signin-ask"`, `  clock data`,
    `  type "signin-code" "TEST-CODE"`, `  clock data`, `  clock settle`] : [];
  const out = [`// Generated smoke tests. They run against the app's local preview (choony studio), where sign-in`,
    `// accepts any eight-character code; the live server emails a real one.`, ``];
  if (cover) out.push(`test "the cover shows once"`, `  clock data`, `  expect tree has "cover-headline"`, `  expect tree missing "tabs"`, `  tap "cover-start"`, `  clock settle`,
    `  expect tree missing "cover-headline"`, `  reload`, `  clock data`, `  expect tree missing "cover-headline"`, ``);
  if (ui.signIn) {
    out.push(`test "nothing shows until signed in"`, `  clock data`, ...past, `  expect tree has "signin-page"`, `  expect tree missing "tabs"`, ``);
    out.push(`test "sign in with an emailed code"`, `  clock data`, ...past, ...signIn, `  expect tree missing "signin-page"`, `  expect tree has "tabs"`,
      `  expect state app.me.name == "Tester"`, ``);
  } else out.push(`test "the app loads its first screen"`, `  clock data`, ...past, `  expect tree missing "retry"`, ...(hero >= 0 ? [`  expect tree has ${q(`headline-${screens[0].id}.s${hero}`)}`] : []), ``);
  out.push(`test "every tab opens"`, `  clock data`, ...past, ...signIn);
  for (const sc of screens) { const r = routeOf(sc.id); out.push(`  tap ${q(`tab-${r}`)}`, `  clock data`, `  expect tree missing "retry"`); }
  out.push(``);
  return out.join("\n");
}

// The code block that follows the first line containing `marker` in one of Exact's docs.
function fenceAfter(file, marker) {
  const text = fs.readFileSync(file, "utf8"), at = text.indexOf(marker);
  if (at < 0) return null;
  const m = /```[a-z]*\n([\s\S]*?)```/.exec(text.slice(at));
  return m ? m[1] : null;
}

// "Continue in Expo": Expo Build's files, copied from the Exact checkout's own docs so they match the
// commit the app is built with, then given this app's name and ids. Returns what it could not find.
export function expoFiles(out, exact, { name, slug, bundleId }) {
  const ref = path.join(exact, "docs/reference.md"), ios = path.join(exact, "docs/recipes/expo-build-ios.md"), android = path.join(exact, "docs/recipes/expo-build-android.md");
  const files = {
    "app.config.js": fenceAfter(ref, "Add a separate `app.config.js`"),
    "eas.json": fenceAfter(ref, "This `eas.json` uses file secrets for signing"),
    ".ci/prepare-native.sh": fenceAfter(ref, "Save the following as `.ci/prepare-native.sh`"),
    ".ci/sign-ios.sh": fenceAfter(ref, "save this as `.ci/sign-ios.sh`"),
    ".eas/build/expo-ios.yml": fenceAfter(ios, "Create `.eas/build/expo-ios.yml`"),
    ".eas/build/expo-android.yml": fenceAfter(android, "Create `.eas/build/expo-android.yml`"),
  };
  if (files["app.config.js"]) files["app.config.js"] = files["app.config.js"].replace("'My app'", q(name).replace(/^"|"$/g, "'")).replace("'my-app'", `'${slug}'`)
    .replace("'com.example.myapp'", `'${bundleId}'`).replace("'com.example.myapp'", `'${bundleId.replace(/-/g, "_")}'`);
  const missing = [];
  for (const [f, body] of Object.entries(files)) {
    if (!body) { missing.push(f); continue; }
    fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
    fs.writeFileSync(path.join(out, f), body);
    if (f.endsWith(".sh")) fs.chmodSync(path.join(out, f), 0o755);
  }
  return missing;
}

// A square 1024 px icon from the brand's logo, when ImageMagick is installed.
function iconFrom(out, app) {
  const uri = app.rules.assets?.logo ?? "", m = /^data:image\/svg\+xml;base64,(.+)$/.exec(uri);
  if (!m) return false;
  fs.mkdirSync(path.join(out, "assets"), { recursive: true });
  const svg = path.join(out, "assets/logo.svg"), png = path.join(out, "assets/icon-1024.png");
  fs.writeFileSync(svg, Buffer.from(m[1], "base64"));
  // The mark in its own colours on a pale tint of the brand colour. (A white silhouette on the accent
  // turned round marks, a pot or a wheel, into a plain disc.)
  const bg = hex(app.ui.brand?.accent) ? mix(app.ui.brand.accent, "#ffffff", 0.86) : "#ffffff";
  const r = spawnSync("magick", ["-background", "none", "-density", "600", svg, "-resize", "680x680", "-gravity", "center", "-background", bg, "-extent", "1024x1024", "-flatten", png], { encoding: "utf8" });
  return r.status === 0 && fs.existsSync(png);
}

function readme({ name, api, bundleId, missing, icon, commit, iap = false }) {
  return `# ${name}: the native app

Built by Choony from the app at ${api}. The screens, rules, sign-in and payments all come from that
server while the app runs, so a change made on Choony reaches this app without a new build (unless
it adds or removes a screen). It is an Exact project: the iPhone, iPad and Mac apps draw each
platform's native controls.

Exact is a preview from Expo (pre-1.0, built from a checkout of github.com/expo/exact). This app is
not an Expo SDK or React Native project; Expo Build only compiles and signs it.

## Set up once

You need Bun and a checkout of Exact${commit ? ` at the commit this app was made with, \`${commit.slice(0, 12)}\`` : ""}:

    git clone https://github.com/expo/exact.git ~/exact${commit ? ` && git -C ~/exact checkout ${commit}` : ""}
    cd ~/exact && bun install --frozen-lockfile && bun scripts/exact.mjs setup
    cd <this folder> && EXACT=~/exact bun exact.mjs --help && bun install

iPhone and Mac builds need Xcode 27 or later.

## Run it

    bun exact.mjs web          # in a browser
    bun exact.mjs mac --run    # on this Mac
    bun exact.mjs ios --run    # on an iPhone Simulator (Xcode 27 or later)
    bun exact.mjs share        # a link that installs it on your iPhone

The first native build takes several minutes; later ones a minute or two.

## Android

Android builds need the Android SDK (platform 37.2, build-tools 37, the NDK) and a JDK 17 or later;
\`bun exact.mjs setup --check --platform android\` in ~/exact names anything missing.

    bun exact.mjs android --release --no-install   # an .apk you can send to any Android phone
    bun exact.mjs android                          # on a connected phone or a running emulator

An .apk installs on any Android phone once its owner allows installs from that app (Android asks).
${iap ? "This app sells in-app, so the first Android build needs \`--write-locks\` once: it pins the billing library." : "The Android libraries are already pinned (\`gradle.lockfile\`)."}

## Continue in Expo (App Store and Google Play)

1. Put this folder in a git repository and create a project at expo.dev.
2. In \`app.config.js\`, set \`extra.eas.projectId\` to that project's id. The bundle id is \`${bundleId}\`.
3. Add Expo's tools: \`bun add --dev expo-modules-autolinking\` and \`bun add --dev --exact eas-cli\`, then \`bun install\`.
4. Signing (iOS): either let Expo manage credentials, or add the secret files \`CI_IOS_P12\`, \`EXACT_PROFILE\`
   and the secret \`CI_IOS_P12_PASSWORD\` to the Expo project's production environment.
   You need an Apple Developer account; Choony cannot sign for you.
5. In the same environment set \`EXACT_NON_EXEMPT_ENCRYPTION\` to \`false\`: the app's only encryption is HTTPS through
   the system, so App Store Connect stops asking the export question at each upload.
6. Build: \`bunx eas build --platform ios --profile exact\` (and \`--platform android\`).
7. Submit from App Store Connect and the Play Console as usual.

The files for this (\`eas.json\`, \`.eas/build/\`, \`.ci/\`) were copied from the Exact docs this app was
built with.${missing.length ? ` Not found there, so not written: ${missing.join(", ")}.` : ""}
${icon ? "The icon (`assets/icon-1024.png`) is the app's logo on a pale tint of its brand colour; replace it if you like." : "Add a square icon of at least 1024 px as `assets/icon-1024.png` (the App Store requires one)."}

## Payments on iPhone

Paid actions open Stripe Checkout in Safari's sheet, where Apple Pay is offered when Stripe has it
switched on. Apple's App Review Guideline 3.1.3(e) requires exactly this for physical goods and for
services used outside the app (bookings, rentals, class passes, items to collect): they must be paid
by a method other than in-app purchase, such as Apple Pay or a card. Guideline 3.1.1 is the
opposite case: anything that unlocks features or content inside the app (premium content, credits
spent in the app) must use in-app purchase. Actions marked that way are sold through the App Store
here: \`store/catalog.json\` lists them, and each needs the same product (same id, consumable) in
App Store Connect. The app's server checks every purchase with Apple's signature before it counts.
`;
}

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, EXACT_FEEDBACK: "0" } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed:\n${(r.stderr || r.stdout || "").slice(-2000)}`);
  return r.stdout;
}

export function translate({ appDir, api, out, exact = process.env.EXACT || path.join(os.homedir(), "PROJECTS/tools/exact"), web = api }) {
  const app = readApp(appDir), name = app.title.slice(0, 30), slug = slugOf(app.ui.brand?.name || app.title), bundleId = `app.choony.${slug.replace(/-/g, "")}`;
  if (!/^https?:\/\/[^\s/]+$/.test(api)) throw new Error("--api must be the app's address, such as https://name.choony.app");
  // Without an Exact checkout (the hosted runner), the project is laid out from the vendored scaffold
  // (vendor.mjs): the same files `exact new` writes, pinned to one Exact commit.
  const hasCheckout = fs.existsSync(path.join(exact, "scripts/exact.mjs"));
  if (!hasCheckout && !fs.existsSync(path.join(SCAFFOLD, "exact.mjs"))) throw new Error(`no Exact checkout at ${exact} and no scaffold (clone github.com/expo/exact; set EXACT)`);
  out = path.resolve(out);
  const fill = (text) => text.replaceAll("__NAME__", path.basename(out)).replaceAll("__TITLE__", name).replaceAll("__BUNDLE__", bundleId).replaceAll("__SLUG__", slug);
  if (!hasCheckout && !fs.existsSync(path.join(out, "exact.mjs"))) {
    for (const f of ["exact.mjs", ".gitignore", "AGENTS.md", "CLAUDE.md", ".vscode/tasks.json", "app.json", "package.json"]) {
      fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
      fs.writeFileSync(path.join(out, f), fill(fs.readFileSync(path.join(SCAFFOLD, f), "utf8")));
    }
    fs.chmodSync(path.join(out, "exact.mjs"), 0o755);
  }
  if (hasCheckout && !fs.existsSync(path.join(out, "exact.mjs"))) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    run("bun", [path.join(exact, "scripts/exact.mjs"), "new", out, "--name", name, "--bundle-id", bundleId, "--with", "ios", "--with", "mac", "--with", "android"], path.dirname(out));
    run("bun", ["exact.mjs", "add", "@exact/in-app-browser"], out);
  }
  const sold = iapOf(app.ui);
  if (sold.size) {
    if (hasCheckout) { const pj = JSON.parse(fs.readFileSync(path.join(out, "package.json"), "utf8")); if (!pj.dependencies?.["@exact/purchases"]) run("bun", ["exact.mjs", "add", "@exact/purchases"], out); }
    else { const pj = JSON.parse(fs.readFileSync(path.join(out, "package.json"), "utf8")); pj.dependencies = { ...(pj.dependencies || {}), "@exact/purchases": "file:.exact/checkout/packages/purchases" }; fs.writeFileSync(path.join(out, "package.json"), JSON.stringify(pj, null, 2) + "\n"); }
    // What the App Store sells (create the same products in App Store Connect); Exact's driver sells from it in tests.
    fs.mkdirSync(path.join(out, "store"), { recursive: true });
    fs.writeFileSync(path.join(out, "store/catalog.json"), JSON.stringify([...sold.values()].map((x) => ({ itemId: x.id, title: x.label.slice(0, 60), description: x.label.slice(0, 120), type: "product",
      price: { currency: x.currency, value: (x.amount / 100).toFixed(2) }, displayPrice: (x.amount / 100).toLocaleString("en", { style: "currency", currency: x.currency }), familyShareable: false, apple: { type: "consumable" } })), null, 2) + "\n");
  }
  fs.writeFileSync(path.join(out, "app.contract"), contractFor(app, web));
  const siw = siwOf(app);
  if (siw.length) for (const pkg of ["@exact/sign-in", "@exact/passkeys"]) {
    const pj = JSON.parse(fs.readFileSync(path.join(out, "package.json"), "utf8"));
    if (pj.dependencies?.[pkg]) continue;
    if (hasCheckout) run("bun", ["exact.mjs", "add", pkg], out);
    else { pj.dependencies = { ...(pj.dependencies || {}), [pkg]: `file:.exact/checkout/packages/${pkg.split("/")[1]}` }; fs.writeFileSync(path.join(out, "package.json"), JSON.stringify(pj, null, 2) + "\n"); }
  }
  if (pushOf(app)) {
    const pj = JSON.parse(fs.readFileSync(path.join(out, "package.json"), "utf8"));
    if (!pj.dependencies?.["@exact/push"]) {
      if (hasCheckout) run("bun", ["exact.mjs", "add", "@exact/push"], out);
      else { pj.dependencies = { ...(pj.dependencies || {}), "@exact/push": "file:.exact/checkout/packages/push" }; fs.writeFileSync(path.join(out, "package.json"), JSON.stringify(pj, null, 2) + "\n"); }
    }
  }
  fs.writeFileSync(path.join(out, "app.ts"), dataModuleFor(api, sold.size > 0, siw, bundleId, pushOf(app)));
  // Android notifications: Firebase's configuration for this app (Choony's Firebase project), beside app.json.
  const gs = app.rules?.auth?.googleServices;
  if (pushOf(app) && gs && typeof gs === "object") fs.writeFileSync(path.join(out, "google-services.json"), JSON.stringify(gs, null, 2) + "\n");
  fs.copyFileSync(path.join(KIT, "choony.ts"), path.join(out, "choony.ts"));
  // Android pins its Maven libraries: the kit's lock files cover the in-app browser. An app that
  // sells in-app adds the billing library, so it writes its own (README: --write-locks, once).
  if (!sold.size) for (const f of ["gradle.lockfile", "gradle-verification.xml"]) fs.copyFileSync(path.join(KIT, "android", f), path.join(out, f));
  fs.mkdirSync(path.join(out, "strings"), { recursive: true });
  for (const f of fs.readdirSync(path.join(KIT, "strings"))) fs.copyFileSync(path.join(KIT, "strings", f), path.join(out, "strings", f));
  fs.writeFileSync(path.join(out, "app.test.contract"), testsFor(app));
  for (const f of ["server.ts"]) fs.rmSync(path.join(out, f), { force: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(out, "app.json"), "utf8"));
  manifest.name = name; manifest.short_name = name.slice(0, 12); manifest.app = { ...(manifest.app || {}), name };
  if (hex(app.ui.brand?.accent)) manifest.theme_color = app.ui.brand.accent;
  const icon = iconFrom(out, app);
  if (icon) manifest.icons = [{ src: "assets/icon-1024.png", purpose: "any maskable" }];
  if (sold.size) manifest.purchases = { catalog: "store/catalog.json" };
  fs.writeFileSync(path.join(out, "app.json"), JSON.stringify(manifest, null, 2) + "\n");
  let missing = [];
  if (hasCheckout) missing = expoFiles(out, exact, { name, slug, bundleId });
  else {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(path.join(SCAFFOLD, "expo"))) {
      const rel = path.relative(path.join(SCAFFOLD, "expo"), f), to = path.join(out, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, fill(fs.readFileSync(f, "utf8")));
      if (to.endsWith(".sh")) fs.chmodSync(to, 0o755);
    }
  }
  const commit = hasCheckout ? spawnSync("git", ["-C", exact, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim() : fs.readFileSync(path.join(SCAFFOLD, "COMMIT"), "utf8").trim();
  fs.writeFileSync(path.join(out, "README.md"), readme({ name, api, bundleId, missing, icon, commit, iap: sold.size > 0 }));
  return { out, name, slug, bundleId, screens: app.ui.screens.length, icon, expoMissing: missing };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = Object.fromEntries(process.argv.slice(2).reduce((acc, x, i, all) => (x.startsWith("--") ? [...acc, [x.slice(2), all[i + 1]]] : acc), []));
  if (a.live && !a.api) a.api = a.live.replace(/\/$/, "");
  if ((!a.app && !a.live) || !a.api || !a.out) { console.error("usage: translate.mjs (--app <built app dir> --api <https://name.choony.app> | --live <https://name.choony.app>) --out <dir> [--exact <checkout>]"); process.exit(2); }
  try {
    if (a.live) a.app = await appFromLive(a.api, fs.mkdtempSync(path.join(os.tmpdir(), "choony-live-")));
    console.log(JSON.stringify(translate({ appDir: a.app, api: a.api, out: a.out, exact: a.exact, web: a.web || a.api })));
  }
  catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
