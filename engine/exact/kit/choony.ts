// Choony's native client runtime: the data module behind every generated Exact app.
// It reads the app's own /manifest.json (screens, rules, prices, the model's shape), so a rebuilt
// app's screens and rules reach the native app without a new native build; only the tabs are fixed
// at export. It formats rows the way server/page.html does, so the web page and the app say the same.
// Sign-in: an emailed code (/auth/start with client "native", then /auth/code); the session token is
// kept in the device's secure store and sent as a bearer token. It never reaches the view.

type Any = any;
type Lang = 'en' | 'fr' | 'es';

const T: Record<Lang, Record<string, string>> = {
  en: { pushFailed: 'Couldn’t turn on notifications on this phone.', addWallet: 'Add to Wallet', pickSeat: 'Pick a seat.', youreIn: 'You’re in', yes: 'Yes', no: 'No', empty: 'Nothing here yet.', needSignIn: 'Sign in to see this.', loading: 'Loading…', as: 'As', acting: 'Acting as',
    choose: 'Choose…', noneYet: 'Nothing to choose yet', fill: 'Fill in', payNote: 'You pay on a secure Stripe page. If the app can’t do it, you are refunded.',
    done: 'Done.', refused: 'That can’t be done.', roleOnly: 'Your role does not allow that. The person who runs this app can give you a role.',
    ownerOnly: 'Only the person who runs this app can do that.', signIn: 'Sign in first.', offline: 'Can’t reach the app. Check your connection, then try again.',
    failed: 'Something went wrong. Try again.', invalid: 'Please check what you entered.', tooMany: 'Too many tries. Wait a few minutes, then try again.',
    badEmail: 'Enter a valid email.', badName: 'Enter your name.', badCode: 'That code is not right, or it has expired.', mailFailed: 'The email could not be sent. Try again.',
    fileWeb: 'Add files on the web version of this app.', testPaid: 'Test payment taken', pay: 'Pay', more: 'more', perDay: '/ day', photoHint: 'A photo, up to 10 MB.', tooBig: 'That file is over 10 MB.', jpegOnly: 'Choose a JPEG or PNG photo (HEIC photos are not accepted here).', uploadFailed: 'The file could not be uploaded. Try again.',
    repeatWeeks: 'How many weeks', repeatDays: 'How many days', made: '{n} added.', code: 'Discount code (optional)', codeUnknown: 'That discount code is not valid.', codeExpired: 'That discount code has expired.', codeUsedUp: 'That discount code has been used up.', codeMember: 'Discount codes don’t apply to memberships.', freeWithCode: 'Free with your code: nothing to pay.',
    notInvited: 'This app is by invitation. Ask the person who runs it to invite your email.', twoStep: 'Two-step sign-in is on: type the six-digit code from your authenticator app in the code box, then sign in again.', badTwoStep: 'That six-digit code is not right. Codes change every 30 seconds.', staffTwoStep: 'Turn on two-step sign-in (Manage on the web, then your account) to do this.', perMonth: '/ month', perYear: '/ year',
    myTickets: 'My tickets', showAtDoor: 'Show the code at the door.', noTickets: 'No tickets yet. Book something and your ticket appears here.', showTicket: 'Show ticket', addCal: 'Add to calendar', checkedIn: 'Checked in', places: 'places',
    door: 'Check-in', ticketCode: 'Ticket code', admit: 'Check in', admittedAs: 'Checked in: {who}', alreadyIn: 'Already checked in', notTicket: 'That is not a valid ticket.', noShow: 'Did not come', inCount: '{n} of {m} in', cancelledSignIn: 'Sign-in was cancelled.', tryAgain: 'Try again.' },
  fr: { pushFailed: 'Impossible d’activer les notifications sur ce téléphone.', addWallet: 'Ajouter à Cartes', pickSeat: 'Choisissez un siège.', youreIn: 'C’est réservé', yes: 'Oui', no: 'Non', empty: 'Rien pour l’instant.', needSignIn: 'Connectez-vous pour voir ceci.', loading: 'Chargement…', as: 'En tant que', acting: 'En tant que',
    choose: 'Choisir…', noneYet: 'Rien à choisir pour l’instant', fill: 'Remplissez', payNote: 'Vous payez sur une page Stripe sécurisée. Si l’app ne peut pas le faire, vous êtes remboursé.',
    done: 'C’est fait.', refused: 'Impossible.', roleOnly: 'Votre rôle ne le permet pas. La personne qui gère cette app peut vous donner un rôle.',
    ownerOnly: 'Seule la personne qui gère cette app peut faire cela.', signIn: 'Connectez-vous d’abord.', offline: 'Impossible de joindre l’app. Vérifiez votre connexion, puis réessayez.',
    failed: 'Un problème est survenu. Réessayez.', invalid: 'Vérifiez ce que vous avez saisi.', tooMany: 'Trop d’essais. Attendez quelques minutes, puis réessayez.',
    badEmail: 'Entrez un courriel valide.', badName: 'Entrez votre nom.', badCode: 'Ce code n’est pas bon, ou il a expiré.', mailFailed: 'Le courriel n’a pas pu partir. Réessayez.',
    fileWeb: 'Ajoutez les fichiers sur la version web de cette app.', testPaid: 'Paiement test reçu', pay: 'Payer', more: 'de plus', perDay: '/ jour', photoHint: 'Une photo, 10 Mo au plus.', tooBig: 'Ce fichier dépasse 10 Mo.', jpegOnly: 'Choisissez une photo JPEG ou PNG (les photos HEIC ne sont pas acceptées ici).', uploadFailed: 'Le fichier n’a pas pu être envoyé. Réessayez.',
    repeatWeeks: 'Combien de semaines', repeatDays: 'Combien de jours', made: '{n} ajoutés.', code: 'Code promo (facultatif)', codeUnknown: 'Ce code promo n’est pas valide.', codeExpired: 'Ce code promo a expiré.', codeUsedUp: 'Ce code promo a déjà été utilisé.', codeMember: 'Les codes promo ne s’appliquent pas aux abonnements.', freeWithCode: 'Gratuit avec votre code : rien à payer.',
    notInvited: 'Cette app est sur invitation. Demandez à la personne qui la gère d’inviter votre courriel.', twoStep: 'La connexion en deux étapes est activée : tapez le code à six chiffres de votre application d’authentification dans la case du code, puis connectez-vous à nouveau.', badTwoStep: 'Ce code à six chiffres n’est pas bon. Les codes changent toutes les 30 secondes.', staffTwoStep: 'Activez la connexion en deux étapes (Gérer sur le web, puis votre compte) pour faire cela.', perMonth: '/ mois', perYear: '/ an',
    myTickets: 'Mes billets', showAtDoor: 'Montrez le code à l’entrée.', noTickets: 'Pas encore de billet. Réservez et votre billet apparaîtra ici.', showTicket: 'Voir le billet', addCal: 'Ajouter au calendrier', checkedIn: 'Entré', places: 'places',
    door: 'Entrée', ticketCode: 'Code du billet', admit: 'Faire entrer', admittedAs: 'Entré : {who}', alreadyIn: 'Déjà entré', notTicket: 'Ce billet n’est pas valide.', noShow: 'Absent', inCount: '{n} sur {m} entrés', cancelledSignIn: 'Connexion annulée.', tryAgain: 'Réessayez.' },
  es: { pushFailed: 'No se pudieron activar las notificaciones en este teléfono.', addWallet: 'Añadir a Cartera', pickSeat: 'Elige un asiento.', youreIn: 'Ya tienes lugar', yes: 'Sí', no: 'No', empty: 'Nada por ahora.', needSignIn: 'Entra para ver esto.', loading: 'Cargando…', as: 'Como', acting: 'Actuando como',
    choose: 'Elegir…', noneYet: 'Nada que elegir todavía', fill: 'Rellena', payNote: 'Pagas en una página segura de Stripe. Si la app no puede hacerlo, se te devuelve el dinero.',
    done: 'Hecho.', refused: 'No se puede hacer.', roleOnly: 'Tu rol no lo permite. Quien lleva esta app puede darte un rol.',
    ownerOnly: 'Solo quien lleva esta app puede hacer eso.', signIn: 'Entra primero.', offline: 'No se puede conectar con la app. Revisa tu conexión y vuelve a intentarlo.',
    failed: 'Algo salió mal. Vuelve a intentarlo.', invalid: 'Revisa lo que escribiste.', tooMany: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
    badEmail: 'Escribe un correo válido.', badName: 'Escribe tu nombre.', badCode: 'Ese código no es correcto, o caducó.', mailFailed: 'No se pudo enviar el correo. Vuelve a intentarlo.',
    fileWeb: 'Añade archivos en la versión web de esta app.', testPaid: 'Pago de prueba recibido', pay: 'Pagar', more: 'más', perDay: '/ día', photoHint: 'Una foto, hasta 10 MB.', tooBig: 'Ese archivo pasa de 10 MB.', jpegOnly: 'Elige una foto JPEG o PNG (aquí no se aceptan fotos HEIC).', uploadFailed: 'No se pudo subir el archivo. Vuelve a intentarlo.',
    repeatWeeks: 'Cuántas semanas', repeatDays: 'Cuántos días', made: '{n} añadidos.', code: 'Código de descuento (opcional)', codeUnknown: 'Ese código de descuento no es válido.', codeExpired: 'Ese código de descuento caducó.', codeUsedUp: 'Ese código de descuento ya se usó.', codeMember: 'Los códigos no se aplican a las membresías.', freeWithCode: 'Gratis con tu código: nada que pagar.',
    notInvited: 'Esta app es por invitación. Pide a quien la gestiona que invite tu correo.', twoStep: 'El acceso en dos pasos está activado: escribe el código de seis dígitos de tu app de autenticación en la casilla del código y vuelve a entrar.', badTwoStep: 'Ese código de seis dígitos no es correcto. Los códigos cambian cada 30 segundos.', staffTwoStep: 'Activa el acceso en dos pasos (Gestionar en la web y luego tu cuenta) para hacer esto.', perMonth: '/ mes', perYear: '/ año',
    myTickets: 'Mis entradas', showAtDoor: 'Muestra el código en la entrada.', noTickets: 'Aún no tienes entradas. Reserva algo y tu entrada aparecerá aquí.', showTicket: 'Ver la entrada', addCal: 'Añadir al calendario', checkedIn: 'Dentro', places: 'plazas',
    door: 'Entrada', ticketCode: 'Código de la entrada', admit: 'Dejar pasar', admittedAs: 'Dentro: {who}', alreadyIn: 'Ya entró', notTicket: 'Esa entrada no es válida.', noShow: 'No vino', inCount: '{n} de {m} dentro', cancelledSignIn: 'Se canceló el acceso.', tryAgain: 'Inténtalo de nuevo.' },
};

// A screen's tab route and path, exactly as engine/exact/translate.mjs writes them into app.contract.
export const routeOf = (id: string) => 'r_' + String(id).replace(/[^A-Za-z0-9]/g, '_');
export const pathOf = (id: string, first: boolean) => (first ? '' : '/' + String(id).toLowerCase().replace(/[^a-z0-9]+/g, '-'));

// Choony's screen icons as Exact symbol roles (roles draw on every host).
const ICONS: Record<string, string> = { calendar: 'calendar', users: 'people', box: 'package', tool: 'settings', book: 'book', cart: 'cart', star: 'star',
  home: 'home', list: 'list', plus: 'add', chat: 'messages', heart: 'heart', clock: 'timer', shield: 'lock' };

declare const exactHost: undefined | (() => string);
// The App Store side of in-app purchases, passed in by app.ts only for apps that sell any (@exact/purchases).
type Purchases = { unfinishedPurchases: () => Promise<Any[]>; consume: (o: { purchaseToken: string }) => Promise<unknown> };

// Sign in with Apple and Google in the native app (only for apps Choony offers them to): passed in by app.ts.
type Siw = { credentials: Any; bundleId: string; openAuthSession: (url: string, o: Any) => Promise<string>; authCallback: () => string };
export function makeAnswer(API: string, purchases?: Purchases, siw?: Siw) {
  // Apple's sheet must open at the press with nothing awaited before it: its one-time value is fetched beforehand.
  let readyNonce: string | null = null;
  let M: Any = null; // the manifest, fetched once per launch
  let lang: Lang = 'en';
  let t = T.en;
  let ME: Any = { signedIn: false };
  // What a submit needs that the view does not hold: each form's fields, command, price and row fill.
  const FORMS = new Map<string, Any>();

  const headers = (store: Any): Record<string, string> => {
    const token = store.get('session');
    return token ? { authorization: `Bearer ${token}`, 'content-type': 'application/json' } : { 'content-type': 'application/json' };
  };
  const get = async (store: Any, path: string) => {
    const res: Any = await fetch(`${API}${path}`, { headers: headers(store), exactTimeout: 10000 } as Any);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Any };
  };
  const post = async (store: Any, path: string, body: unknown) => {
    const res: Any = await fetch(`${API}${path}`, { method: 'POST', headers: headers(store), body: JSON.stringify(body), exactTimeout: 15000 } as Any);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Any };
  };
  const offline = (e: unknown) => { if ((e as { code?: string })?.code === 'bake') throw e; return { ok: false, error: t.offline, url: '', message: '' }; };
  const abs = (u: string) => (u.startsWith('/') ? API + u : u);

  // ---- formatting, as server/page.html does it ----
  const words = (s: string) => String(s).replace(/(At|Time|Date|Day)(Ms|Millis|Epoch)$/, '$1').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  const roleList = (x: unknown): string[] => (typeof x === 'string' ? [x] : Array.isArray(x) ? x : []);
  const canSee = (x: Any) => (!x?.owner || !!ME?.owner) && (!roleList(x?.role).length || !!ME?.owner || roleList(x.role).some((r) => (ME?.roles || []).includes(r)));
  const timeName = (n: string) => /^(at|time|date|when|until|since|day|start|end|starts|ends|begins|opens|closes|due|deadline)$/i.test(n) || /(At|Time|Date|When|Until|Since|Day)(Ms|Millis|Epoch)?$/.test(n);
  const isIsoTime = (f: Any) => f.type === 'string' && timeName(f.name);
  const isTime = (f: Any) => (f.type === 'integer' || f.type === 'number') && timeName(f.name);
  const moneyCols = () => { const s = new Set<string>(); for (const sc of M?.ui?.screens || []) for (const x of sc.sections || []) for (const c of x.money || []) s.add(c); return s; };
  const priceCols = () => new Set<string>([...Object.values<Any>(M?.prices || {}).map((p) => p.column).filter(Boolean), ...moneyCols()]);
  const currency = () => String(Object.values<Any>(M?.prices || {})[0]?.currency || 'cad').toUpperCase();
  const cash = (cents: number, cur = currency()) => (cents / 100).toLocaleString(lang, { style: 'currency', currency: cur, maximumFractionDigits: cents % 100 ? 2 : 0 });
  const day = (v: number) => new Date(v).toLocaleDateString(lang, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const stamp = (v: number | string) => new Date(v).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
  // People's names: the server tells same-named people apart with a tag ("Maya (4821)"); it shows only
  // where two people on screen share a name.
  let PEOPLE = new Set<string>(), TWINS = new Set<string>();
  const plainName = (v: string) => { const m = /^(.*\S) \((\d{4})\)$/.exec(v); return m && !TWINS.has(m[1]!) ? m[1]! : v; };
  const fmt = (k: string, v: Any): string => {
    if (typeof v === 'string' && PEOPLE.has(k)) return plainName(v);
    if (typeof v === 'boolean') return v ? t.yes : t.no;
    if (typeof v === 'number' && priceCols().has(k)) return cash(v);
    if (typeof v === 'number' && v > 1e12 && v < 1e14) return v % 86400000 === 0 ? day(v) : stamp(v);
    if (typeof v === 'number' && /(^at$|At|Time|Date)(Ms)?$/.test(k) && v > 1e11) return stamp(v);
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return stamp(v);
    return v == null ? '' : String(v);
  };
  const itemText = (tpl: Any, row: Any): string => tpl == null ? '' : /\{\w+\}/.test(tpl)
    ? String(tpl).replace(/(?:CA\$|US\$|C\$|\$)?\s?\{(\w+)\}(\s?(?:¢|cents?\b))?/g, (m: string, k: string, unit: string) => (priceCols().has(k) || (unit && typeof row[k] === 'number')
      ? (priceCols().has(k) ? fmt(k, row[k]) : m.replace(`{${k}}`, '').replace(unit, '').trim() + cash(row[k])) : m.replace(`{${k}}`, fmt(k, row[k])))).trim()
    : fmt(tpl, row[tpl]);
  const tone = (s: string) => /\b(full|closed|cancel|ended|sold out|out of stock|overdue|late|reject|complet|fermé|annul|terminé|épuisé|retard|lleno|cerrad|cancelad|terminad|agotad|atrasad)/i.test(s) ? 'bad'
    : /\b(open|available|active|confirmed|paid|free|in stock|ready|approved|ouvert|disponible|actif|confirmé|payé|libre|prêt|abiert|activ|confirmad|pagad|list)/i.test(s) ? 'good' : '';
  const isFile = (v: Any) => typeof v === 'string' && (/^\/files\/[a-f0-9]{32}\.(jpg|png|webp|gif)$/.test(v) || /^https:\/\/run\.choony\.app\/files\/[a-z0-9]+\/[a-f0-9]{32}\.(jpg|png|webp|gif)$/.test(v));
  const priceOf = (cmd: string) => (M?.prices || {})[cmd];
  const moneyLabel = (a: Any, r: Any) => { const pr = a && priceOf(a.command); const cents = pr ? (pr.column ? Number(r?.[pr.column]) : pr.amount) : 0; return pr && cents >= 100 ? cash(cents, String(pr.currency).toUpperCase()) : ''; };
  const cmdOf = (tag: string) => (M?.shape?.commands || []).find((c: Any) => c.tag === tag);
  const viewShape = (n: string) => (M?.shape?.views || []).find((v: Any) => v.name === n);
  const ruleFor = (refusal: string) => (M?.rules || []).find((r: Any) => r.refusal && String(r.refusal).toLowerCase() === String(refusal).toLowerCase());

  // ---- forms ----
  function fieldsOf(key: string, sec: Any, prefill: Any, views: Map<string, Any>) {
    const c = cmdOf(sec.command); if (!c) return null;
    const spec = sec.fields || {}, hidden = new Set<string>(sec.hide || []);
    // "me", "myRole" and "now" (the time) are filled by the server: never typed.
    for (const f of c.fields) if (spec[f.name]?.me || spec[f.name]?.myRole || spec[f.name]?.now || f.name in prefill) hidden.add(f.name);
    const allowed = roleList(sec.role), usable = (ME?.owner ? roleList(M.roles) : ME?.roles || []).filter((r: string) => !allowed.length || allowed.includes(r));
    const roleField = c.fields.find((f: Any) => spec[f.name]?.myRole);
    // The two date fields a per-day price counts between are dates, whatever they are called.
    const dayFields: string[] = priceOf(c.tag)?.per?.days || [];
    const fields: Any[] = [];
    if (roleField && usable.length > 1) fields.push({ key: `${key}/${roleField.name}`, name: roleField.name, label: t.acting, hint: '', placeholder: '', kind: 'select', required: true, options: usable.map((r: string) => ({ value: r, label: r })) });
    for (const f of c.fields) {
      if (hidden.has(f.name)) continue;
      const o = spec[f.name] || {}, base = { key: `${key}/${f.name}`, name: f.name, label: o.label || words(f.name), hint: '', placeholder: o.placeholder || '', required: !f.optional, options: [] as Any[] };
      const machine = (isTime(f) || isIsoTime(f)) && /epoch|millisecond|timestamp|unix|\biso\b|\d{10,}|yyyy|T\d\d:/i.test(o.hint || '');
      base.hint = o.hint && !machine ? o.hint : '';
      if (o.file) { fields.push({ ...base, kind: 'file', hint: base.hint || t.photoHint }); continue; }
      // A reserved seat: the free seats on the map (the server refuses one that went meanwhile).
      if (o.seatMap) {
        const m = o.seatMap, rows: string[] = Array.isArray(m.rows) ? m.rows.map((r: Any) => String(r).toUpperCase()) : 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('').slice(0, Math.max(1, Math.min(24, +m.rows || 0)));
        const per = Math.max(1, Math.min(60, +m.per || 0)), missing = (m.missing || []).map((x: Any) => String(x).toUpperCase());
        const [vn, list, col] = String(m.from || '').split('.'), have: Any[] = views.get(vn)?.[list] || [];
        const taken = new Set(have.filter((r) => Object.entries<string>(m.match || {}).every(([c2, fld]) => String(r?.[c2]) === String(prefill?.[fld]))).map((r) => String(r?.[col] ?? '').toUpperCase()));
        fields.push({ ...base, kind: 'select', hint: base.hint || t.pickSeat, options: rows.flatMap((r) => Array.from({ length: per }, (_, i) => `${r}${i + 1}`)).filter((id) => !missing.includes(id) && !taken.has(id)).map((id) => ({ value: id, label: id })) });
        continue;
      }
      if (o.from) {
        const [vn, list, col] = String(o.from).split('.'), st = views.get(vn) || {}, rows: Any[] = st[list] || [];
        fields.push({ ...base, kind: 'select', options: rows.map((r) => ({ value: String(r[col]), label: o.show ? itemText(o.show, r) : String(r[col]) })) });
        continue;
      }
      if (f.type === 'enum') { fields.push({ ...base, kind: 'select', options: (f.enum || []).map((v: Any) => ({ value: String(v), label: String(v) })) }); continue; }
      if (f.type === 'boolean') { fields.push({ ...base, kind: 'bool' }); continue; }
      if (isIsoTime(f) || isTime(f) || dayFields.includes(f.name)) { fields.push({ ...base, kind: 'datetime' }); continue; }
      if (f.type === 'integer' || f.type === 'number') { fields.push({ ...base, kind: 'number' }); continue; }
      fields.push({ ...base, kind: /email/i.test(f.name) ? 'email' : 'text' });
    }
    // A weekly (or daily) series from one owner's form; a discount code on anything paid once.
    if (sec.repeat) fields.push({ key: `${key}/_repeat`, name: '_repeat', label: sec.repeat.every === 'day' ? t.repeatDays : t.repeatWeeks, hint: '', placeholder: '1', required: false, options: [], kind: 'number' });
    const pr0 = priceOf(c.tag);
    if (pr0 && !pr0.every && !pr0.cart && M.codes && !(M?.iap || {})[c.tag]) fields.push({ key: `${key}/_code`, name: '_code', label: t.code, hint: '', placeholder: '', required: false, options: [], kind: 'text' });
    const pr = priceOf(c.tag), mine = c.fields.some((f: Any) => spec[f.name]?.me);
    const unitCost = pr ? (pr.amount ? cash(pr.amount, String(pr.currency).toUpperCase()) : (pr.column && prefill.__row ? moneyLabel(sec, prefill.__row) : '')) : '';
    const cost = unitCost && dayFields.length ? `${unitCost} ${t.perDay}` : unitCost && pr?.every ? `${unitCost} ${pr.every === 'year' ? t.perYear : t.perMonth}` : unitCost;
    const roleNote = roleField && usable.length === 1 ? ` · ${usable[0]}` : '';
    FORMS.set(key, { command: c.tag, fields: c.fields, spec, prefill, dayFields, done: sec.done || '', role: roleField && usable.length === 1 ? { name: roleField.name, value: usable[0] } : null });
    return {
      key, command: c.tag, title: sec.title || sec.label || words(c.tag), text: sec.text || '', submit: pr ? `${sec.submit || sec.label || t.pay}${cost && !/\d/.test(sec.submit || sec.label || '') ? ` · ${cost}` : ''}` : (sec.submit || sec.label || words(c.tag)),
      done: sec.done || '', paid: !!pr, needSignIn: !!M.signIn && !ME?.signedIn && (mine || !!roleField || !!sec.owner || roleList(sec.role).length > 0),
      note: [sec.text, ...fields.map((f) => f.hint).filter(Boolean), (mine || roleField) && ME?.signedIn ? `${t.as} ${plainName(String(ME.handle))}${roleNote}` : '', pr ? t.payNote : ''].filter(Boolean).join(' · '),
      asLine: (mine || roleField) && ME?.signedIn ? `${t.as} ${plainName(String(ME.handle))}${roleNote}` : '',
      blocked: '', fields,
    };
  }

  // ---- which of a row's actions fit this person now (the same choice as the web page) ----
  // An action that undoes another ("cancels") shows only to someone holding that row; the others to
  // everyone else; a waitlist when the row is full ("3 of 3").
  function holds(a: Any, r: Any, views: Map<string, Any>): boolean | null {
    if (!ME?.signedIn) return false;
    const fill = Object.entries<string>(a.fill || {}); if (!fill.length) return null;
    const UI = M.ui || {}, lists: Any[] = UI.tickets?.view ? [{ view: UI.tickets.view, list: UI.tickets.list, who: UI.tickets.who }] : [];
    for (const sc of UI.screens || []) for (const x of sc.sections || []) if (x.mine && x.view && x.list) lists.push({ view: x.view, list: x.list, who: x.mine });
    let known = false;
    for (const h of lists) {
      const cols = (viewShape(h.view)?.state?.lists?.[h.list] || []).map((c: Any) => c.name);
      if (!cols.includes(h.who) || !fill.every(([f]) => cols.includes(f))) continue;
      const rows = views.get(h.view)?.[h.list]; if (!Array.isArray(rows)) continue;
      known = true;
      if (rows.some((b: Any) => String(b[h.who]) === String(ME.handle) && fill.every(([f, col]) => String(b[f]) === String(r[col])))) return true;
    }
    return known ? false : null;
  }
  function pickActs(sec: Any, r: Any, acts: Any[], views: Map<string, Any>) {
    const it = sec.item || {}, txt = [it.subtitle, ...(it.meta || [])].filter((m: Any) => m && /\{/.test(m)).map((m: string) => itemText(m, r)).join(' ');
    const m = /(\d+)\s*(?:of|\/|de|sur|von)\s*(\d+)/i.exec(txt), full = m && +m[2] > 0 ? +m[1] >= +m[2] : null;
    const wait = (a: Any) => /wait|attente|espera/i.test(`${a.label || ''} ${a.command}`);
    const undo = acts.filter((x) => x.a.cancels), take = acts.filter((x) => !x.a.cancels), held = undo.length ? holds(undo[0].a, r, views) : null;
    let list = undo.length && held === true ? undo : undo.length && held === false ? take : acts;
    if (full === true) list = [...list.filter((x) => wait(x.a)), ...list.filter((x) => !wait(x.a))];
    else if (full === false && list.some((x) => !wait(x.a))) list = list.filter((x) => !wait(x.a));
    return { list, held: held === true };
  }
  // A list whose title is only an id ("{classId}") shows what that id names in another list.
  function linked(sec: Any, r: Any, views: Map<string, Any>) {
    const m = /^\{(\w+)\}$/.exec(String(sec.item?.title || '')); if (!m) return null;
    const k = m[1], at = (M.ui || {}).tickets?.event?.at;
    for (const sc of (M.ui || {}).screens || []) for (const x of sc.sections || []) {
      if (x === sec || x.type !== 'list' || !x.item?.title || new RegExp('\\{' + k + '\\}').test(x.item.title)) continue;
      const rows: Any[] = views.get(x.view)?.[x.list] || [], hit = rows.find((y) => y[k] != null && String(y[k]) === String(r[k]));
      if (hit) return { title: itemText(x.item.title, hit), sub: x.item.subtitle ? itemText(x.item.subtitle, hit) : at && hit[at] != null ? fmt(at, hit[at]) : '' };
    }
    return null;
  }

  // ---- one list section's rows ----
  function rowsOf(sKey: string, sec: Any, rows: Any[], views: Map<string, Any>, base: string) {
    const it = sec.item || {}, acts = (sec.actions || []).map((a: Any, ai: number) => ({ a, ai })).filter((y: Any) => canSee(y.a));
    const own = sec.mine ? (r: Any) => !!ME?.signedIn && String(r[sec.mine]) === String(ME.handle) : () => true;
    const imgCol = it.image ? String(it.image).replace(/[{}]/g, '') : '';
    const cols = (sec.columns && sec.columns.length ? sec.columns : (it.meta || []).filter((m: string) => !/\{/.test(m))).map((c: Any) => (typeof c === 'string' ? { value: c } : c));
    const numeric = (k: string) => moneyCols().has(k) || priceCols().has(k) || !!viewShape(sec.view)?.state?.lists?.[sec.list]?.find((f: Any) => f.name === k && (f.type === 'integer' || f.type === 'number') && !isTime(f));
    return rows.map((r, ri) => ({ r, ri })).filter((x) => own(x.r)).map(({ r, ri }) => {
      const ln = linked(sec, r, views), title = ln ? ln.title : itemText(it.title, r) || String(Object.values(r)[0] ?? ''), sub = ln ? ln.sub : it.subtitle ? itemText(it.subtitle, r) : '';
      const pick = pickActs(sec, r, acts, views);
      const part = /(\d+)\s*(?:of|\/|de|sur|von)\s*(\d+)/i.exec(sub), meter = part && +part[2] > 0 ? Math.min(1, +part[1] / +part[2]) : -1;
      const chips = (it.meta || []).filter((m: string) => /\{/.test(m) || (!/(^id|Id|ID)$/.test(m) && r[m] !== false)).map((m: string) => {
        const label = priceCols().has(m) ? words(m).replace(/ Cents$/, '') : words(m);
        const text = /\{/.test(m) ? itemText(m, r) : r[m] === true ? words(m) : `${label}: ${fmt(m, r[m])}`; return { text, tone: tone(text) }; });
      if (pick.held) chips.push({ text: t.youreIn, tone: 'good' });
      const cells = sec.layout === 'table' ? cols.map((c: Any) => { const raw = /\{/.test(c.value) ? itemText(c.value, r) : fmt(c.value, r[c.value]), v = r[c.value], n = numeric(c.value);
        return { label: c.label || words(String(c.value).replace(/[{}]/g, '')).replace(/ Cents$/, ''), text: raw, tone: n ? '' : tone(raw), numeric: n, sign: n && typeof v === 'number' && sec.signed ? (v < 0 ? 'neg' : v > 0 ? 'pos' : '') : '' }; }) : [];
      const amt = sec.layout === 'feed' && sec.amount && r[sec.amount] != null ? r[sec.amount] : null;
      const price = moneyLabel(acts[0]?.a, r) + (acts[0] && priceOf(acts[0].a.command)?.per?.days ? ` ${t.perDay}` : '');
      const actions = pick.list.map(({ a, ai }: Any) => {
        const key = `${sKey}.a${ai}.r${ri}`, prefill: Any = { __row: r };
        for (const [field, col] of Object.entries<string>(a.fill || {})) prefill[field] = r[col];
        const form = fieldsOf(key, { ...a, title: a.label, submit: a.label }, prefill, views);
        const p = moneyLabel(a, r);
        return { key, label: `${a.label}${p && !/\d/.test(a.label) ? ` · ${p}` : ''}`, sheet: !!form && form.fields.length > 0, href: `${base}/do/${key}`, forms: form ? [form] : [] };
      });
      const when = sec.date ? r[sec.date] : null, d = when == null ? null : new Date(typeof when === 'number' ? when : Date.parse(when));
      return {
        key: `${sKey}.r${ri}`, title, subtitle: sub, image: imgCol && isFile(r[imgCol]) ? abs(r[imgCol]) : '', initial: title.trim().charAt(0).toUpperCase(),
        meter, chips, cells, group: sec.group ? String(r[sec.group] ?? '') : '',
        day: d && !isNaN(+d) ? d.toLocaleDateString(lang, { weekday: 'long', month: 'long', day: 'numeric' }) : '', sortAt: d && !isNaN(+d) ? +d : 0,
        amount: amt == null ? '' : `${sec.signed && typeof amt === 'number' && amt > 0 ? '+' : ''}${fmt(sec.amount, amt)}`,
        amountSign: sec.signed && typeof amt === 'number' ? (amt < 0 ? 'neg' : amt > 0 ? 'pos' : '') : '', actions,
      };
    });
  }

  async function loadApp([wanted]: Any[], store: Any) {
    lang = (['en', 'fr', 'es'].includes(wanted) ? wanted : 'en') as Lang; t = T[lang];
    if (!M) { const m = await get(store, '/manifest.json'); if (m.status !== 200) throw new Error('The app could not be loaded.'); M = m.body; }
    // The app's fixed words follow the language the app is written in, so a screen never mixes two.
    if (Array.isArray(M.langs) && M.langs.length) { const ok = M.langs.filter((l: string) => ['en', 'fr', 'es'].includes(l)); if (ok.length) { lang = (ok.includes(wanted) ? wanted : ok[0]) as Lang; t = T[lang]; } }
    ME = { signedIn: false };
    if (siw && M.signIn && !store.get('session') && (M.signInWith || []).includes('apple') && !readyNonce) await prepareNonce(store);
    if (M.signIn && store.get('session')) {
      const me = await get(store, '/auth/me');
      if (me.status === 200 && me.body.signedIn) ME = me.body; else if (me.status === 200) store.forget('session');
    }
    const UI = M.ui || { screens: [] };
    // Each view the screens show, fetched once per refresh.
    const names = new Set<string>();
    for (const sc of UI.screens || []) for (const sec of sc.sections || []) { if (sec.view) names.add(sec.view); for (const f of Object.values<Any>(sec.fields || {})) if (f?.from) names.add(String(f.from).split('.')[0]); for (const a of sec.actions || []) for (const f of Object.values<Any>(a.fields || {})) if (f?.from) names.add(String(f.from).split('.')[0]); }
    if (M.signIn && UI.tickets?.view && viewShape(UI.tickets.view)) names.add(UI.tickets.view);
    const views = new Map<string, Any>(), denied = new Set<string>();
    await Promise.all([...names].map(async (n) => {
      const r = await get(store, `/api/view/${n}/${encodeURIComponent(viewShape(n)?.constKey ?? 'all')}`);
      if (r.status === 200 && r.body.ok) views.set(n, r.body.state); else if (r.status === 401 || r.status === 403) denied.add(n); else throw new Error('The app could not load a list.');
    }));
    // Which columns name a person (filled from "me", the tickets' who, a list's mine), and which names repeat.
    PEOPLE = new Set<string>([UI.tickets?.who].filter(Boolean));
    for (const sc of UI.screens || []) for (const sec of sc.sections || []) { if (sec.mine) PEOPLE.add(sec.mine); for (const a of [sec, ...(sec.actions || [])]) for (const [f, o] of Object.entries<Any>(a.fields || {})) if (o?.me) PEOPLE.add(f); }
    const bases = new Map<string, Set<string>>();
    for (const st of views.values()) for (const list of Object.values<Any>(st || {})) if (Array.isArray(list)) for (const r of list) for (const k of PEOPLE) { const m = /^(.*\S) \((\d{4})\)$/.exec(String(r?.[k] ?? '')); if (m) bases.set(m[1]!, new Set([...(bases.get(m[1]!) ?? []), m[0]])); }
    TWINS = new Set([...bases].filter(([, s]) => s.size > 1).map(([b]) => b));
    // Notifications: on when this phone's token is one the app's server keeps for this person.
    let pushOn = false;
    if (M.nativePush && ME?.signedIn && store.get('push-token')) { const p = await get(store, '/api/push'); pushOn = !!(p.status === 200 && [...(p.body.mine?.apns ?? []), ...(p.body.mine?.fcm ?? [])].includes(store.get('push-token'))); if (!pushOn) store.forget('push-token'); }
    FORMS.clear();
    const screens = (UI.screens || []).map((sc: Any, sn: number) => {
      const path = pathOf(sc.id, sn === 0);
      const sections = (sc.sections || []).map((sec: Any, si: number) => {
        const key = `${sc.id}.s${si}`;
        const base = { key, type: String(sec.type), layout: String(sec.layout || 'cards'), title: sec.title || '', text: sec.text || '', headline: '', kicker: '', ctaLabel: '', ctaScreen: '', image: '',
          empty: sec.empty || t.empty, needSignIn: false, visible: true, rows: [] as Any[], groups: [] as Any[], stat: '', forms: [] as Any[] };
        if (sec.type === 'hero') return { ...base, headline: sec.headline || UI.brand?.name || '', kicker: UI.brand?.tagline || '', ctaLabel: sec.cta?.label || '', ctaScreen: sec.cta?.screen ? routeOf(sec.cta.screen) : '', image: M.assets?.hero ? abs(M.assets.hero) : '' };
        if (!canSee(sec)) return { ...base, visible: false };
        if (sec.type === 'stat') {
          const st = views.get(sec.view), rows: Any[] = st ? st[sec.list] || [] : [];
          const n = st == null ? '–' : sec.count ? rows.length : sec.sum ? rows.reduce((a, r) => a + (Number(r[sec.sum]) || 0), 0) : st[sec.field];
          return { ...base, title: sec.label || '', stat: sec.sum && typeof n === 'number' && priceCols().has(sec.sum) ? cash(n) : String(n ?? '') };
        }
        if (sec.type === 'form') { const form = fieldsOf(key, sec, {}, views); return { ...base, title: sec.title || '', forms: form ? [form] : [] }; }
        if (sec.type === 'list') {
          if ((sec.mine || sec.private) && M.signIn && !ME?.signedIn) return { ...base, needSignIn: true };
          if (denied.has(sec.view)) return { ...base, needSignIn: !ME?.signedIn, visible: !!ME?.signedIn ? false : true };
          const st = views.get(sec.view) || {}, rows = rowsOf(key, sec, st[sec.list] || [], views, path);
          let groups: Any[] = [];
          if (sec.layout === 'board' && sec.group) {
            const order = [...(sec.groups || [])]; for (const r of rows) if (!order.includes(r.group)) order.push(r.group);
            groups = order.map((g) => ({ name: words(g) || '—', rows: rows.filter((r) => r.group === g) }));
          } else if (sec.layout === 'agenda' && sec.date) {
            const days = new Map<string, Any[]>(); for (const r of [...rows].sort((a, b) => a.sortAt - b.sortAt)) { if (!days.has(r.day)) days.set(r.day, []); days.get(r.day)!.push(r); }
            groups = [...days].map(([name, rs]) => ({ name, rows: rs }));
          }
          return { ...base, rows: rows.map(({ sortAt, ...r }) => r), groups: groups.map((g) => ({ name: g.name, rows: g.rows.map(({ sortAt, ...r }: Any) => r) })) };
        }
        return { ...base, visible: false };
      });
      const main = sections.filter((x: Any) => x.type === 'form' || x.type === 'list');
      const needsSignIn = !!M.signIn && !ME?.signedIn && sections.some((x: Any) => x.visible && (x.needSignIn || x.forms.some((f: Any) => f.needSignIn) || x.rows.some((r: Any) => r.actions.length > 0)));
      return { id: sc.id, route: routeOf(sc.id), title: sc.title || words(sc.id), icon: `symbol:${ICONS[sc.icon] || 'list'}`, visible: main.length === 0 || main.some((x: Any) => x.visible), needsSignIn, sections };
    });
    // Tickets (the app's "tickets"): the person's own, with their QR code, and the door for the owner and staff.
    if (M.tickets && M.signIn) {
      const section = (key: string, extra: Any) => ({ key, type: 'list', layout: 'cards', title: '', text: '', headline: '', kicker: '', ctaLabel: '', ctaScreen: '', image: '', empty: t.empty, needSignIn: false, visible: true, rows: [] as Any[], groups: [] as Any[], stat: '', forms: [] as Any[], ...extra });
      const row = (key: string, x: Any) => ({ key, title: '', subtitle: '', image: '', initial: '', meter: -1, chips: [] as Any[], cells: [] as Any[], group: '', day: '', amount: '', amountSign: '', actions: [] as Any[], ...x });
      const button = (key: string, label: string, form: Any) => { FORMS.set(key, form); return { key, label, sheet: false, href: `${pathOf(key.startsWith('__door') ? '__door' : '__tickets', false)}/do/${key}`, forms: [{ key, command: form.command, title: label, text: '', submit: label, done: '', paid: false, needSignIn: false, note: '', asLine: '', blocked: '', fields: [] }] }; };
      const mine = ME?.signedIn ? await get(store, '/api/tickets') : { status: 401, body: {} };
      const tix: Any[] = mine.status === 200 && mine.body.ok ? mine.body.tickets : [];
      screens.push({ id: '__tickets', route: routeOf('__tickets'), title: t.myTickets, icon: 'symbol:star', visible: !!ME?.signedIn, needsSignIn: !ME?.signedIn, sections: [section('__tickets.s0', {
        title: t.myTickets, text: tix.length ? t.showAtDoor : '', empty: t.noTickets, needSignIn: !ME?.signedIn,
        rows: tix.map((x, i) => row(`__tickets.s0.r${i}`, { title: x.title, subtitle: [x.at ? stamp(x.at) : '', x.detail || ''].filter(Boolean).join(' · '), image: `${API}/api/ticket/${x.code}.png`,
          chips: [{ text: x.code, tone: '' }, ...(x.count > 1 ? [{ text: `${x.count} ${t.places}`, tone: '' }] : []), ...(x.admitted ? [{ text: t.checkedIn, tone: 'good' }] : [])],
          actions: [button(`__tickets.s0.r${i}.a0`, t.showTicket, { command: '__open', url: `${API}/t/${x.code}` }), ...(x.at ? [button(`__tickets.s0.r${i}.a1`, t.addCal, { command: '__open', url: `${API}/api/ticket/${x.code}.ics` })] : []), ...(M.wallet ? [button(`__tickets.s0.r${i}.a2`, t.addWallet, { command: '__open', url: `${API}/api/ticket/${x.code}.pkpass?lang=${lang}` })] : [])] })),
      })] });
      const staff = !!ME?.owner || roleList(M.tickets.checkin).some((r) => (ME?.roles || []).includes(r));
      const all = staff ? await get(store, '/api/checkins') : { status: 403, body: {} };
      const list: Any[] = all.status === 200 && all.body.ok ? all.body.tickets : [];
      FORMS.set('__door.s0', { command: '__checkin', fields: [{ name: 'code', type: 'string' }], spec: { code: { label: t.ticketCode } }, prefill: {}, dayFields: [], done: '' });
      const now = Date.now();
      screens.push({ id: '__door', route: routeOf('__door'), title: t.door, icon: 'symbol:lock', visible: staff, needsSignIn: false, sections: [
        { ...section('__door.s0', { type: 'form', title: t.door }), forms: [{ key: '__door.s0', command: '__checkin', title: t.door, text: '', submit: t.admit, done: '', paid: false, needSignIn: false, note: '', asLine: '', blocked: '',
          fields: [{ key: '__door.s0/code', name: 'code', label: t.ticketCode, hint: '', placeholder: 'ABCDE FGHJK', required: true, options: [], kind: 'text' }] }] },
        section('__door.s1', { title: t.door, layout: 'table', rows: list.map((x, i) => row(`__door.s1.r${i}`, { title: `${plainName(String(x.who))}${x.count > 1 ? ` · ${x.count}` : ''}`, subtitle: `${x.title}${x.at ? ` · ${stamp(x.at)}` : ''}`,
          chips: x.admitted ? [{ text: t.checkedIn, tone: 'good' }] : x.at && x.at + 3600000 < now ? [{ text: t.noShow, tone: 'bad' }] : [],
          actions: x.admitted ? [] : [button(`__door.s1.r${i}.a0`, t.admit, { command: '__admit', code: x.code })] })) }),
      ] });
    }
    // The cover: the first screen's hero, shown full screen at first launch.
    const hero = (UI.screens?.[0]?.sections || []).find((x: Any) => x.type === 'hero');
    const cover = { image: M.assets?.hero ? abs(M.assets.hero) : '', headline: hero?.headline || UI.brand?.name || M.title || '', kicker: UI.brand?.tagline || '', text: hero?.text || '' };
    // Corners follow the brand like the web page: brand.theme.corners, else its look's own radius.
    const th = UI.brand?.theme || {}, LOOK_R: Record<string, number> = { editorial: 3, bold: 0, night: 18, soft: 28, ledger: 6, market: 14, civic: 4, gallery: 0 };
    const r = ({ sharp: 0, soft: 10, round: 26 } as Record<string, number>)[th.corners] ?? LOOK_R[th.look] ?? 24; // no look: the original web look's rounded cards
    const corners = r === 0 ? { thumb: 0, image: 0 } : r <= 6 ? { thumb: 4, image: 6 } : r <= 14 ? { thumb: 10, image: 12 } : { thumb: 16, image: 20 };
    return { title: M.title || UI.brand?.name || 'App', tagline: UI.brand?.tagline || '', signIn: !!M.signIn, signInWith: siw ? roleList(M.signInWith).filter((x) => x === 'apple' || (x === 'google' && !!M.signInVia)) : [], cover, corners,
      me: { signedIn: !!ME?.signedIn, name: plainName(String(ME?.handle ?? '')), email: String(ME?.email ?? ''), owner: !!ME?.owner, roles: roleList(ME?.roles), pushOn }, screens };
  }

  // A form's drafts become the command's body, typed as the model wants.
  function bodyOf(form: Any, drafts: Any[], key: string): { body?: Any; error?: string } {
    const val = (n: string) => String(drafts.find((d: Any) => d.key === `${key}/${n}`)?.value ?? '');
    const body: Any = {};
    for (const [k, v] of Object.entries<Any>(form.prefill)) if (k !== '__row') body[k] = v;
    for (const f of form.fields) {
      const o = form.spec[f.name] || {};
      if (f.name in body) continue;
      if (o.me) { body[f.name] = 'me'; continue; }
      if (o.now) continue;
      if (o.myRole) { body[f.name] = form.role?.value ?? val(f.name); continue; }
      const raw = val(f.name).trim();
      if (raw === '') { if (!f.optional) return { error: `${t.fill}: ${o.label || words(f.name)}` }; continue; }
      if (f.type === 'boolean') body[f.name] = raw === 'true';
      else if (isIsoTime(f)) body[f.name] = new Date(raw).toISOString();
      else if (isTime(f) || form.dayFields.includes(f.name)) { const ms = new Date(raw).getTime(); if (!Number.isFinite(ms)) return { error: `${t.invalid} (${o.label || words(f.name)})` }; body[f.name] = ms; }
      else if (f.type === 'integer' || f.type === 'number') { const n = Number(raw); if (!Number.isFinite(n)) return { error: `${t.invalid} (${o.label || words(f.name)})` }; body[f.name] = f.type === 'integer' ? Math.round(n) : n; }
      else body[f.name] = raw;
    }
    const rp = val('_repeat').trim(), code = val('_code').trim();
    if (rp) { const n = Math.round(Number(rp)); if (!(n >= 1 && n <= 52)) return { error: `${t.invalid} (${t.repeatWeeks})` }; if (n > 1) body._repeat = n; }
    if (code) body.code = code;
    return { body };
  }
  const explain = (b: Any) => b.refused ? (ruleFor(b.refused)?.always || ruleFor(b.refused)?.story || words(b.refused))
    : b.error === 'code_unknown' ? t.codeUnknown : b.error === 'code_expired' ? t.codeExpired : b.error === 'code_used_up' ? t.codeUsedUp : b.error === 'code_not_for_membership' ? t.codeMember
    : b.error === 'not_invited' ? t.notInvited : b.error === 'two_step_required' ? t.staffTwoStep
    : b.error === 'role_only' ? t.roleOnly : b.error === 'owner_only' ? t.ownerOnly : b.error === 'sign_in' ? t.signIn : b.error === 'too_many' ? t.tooMany : b.error === 'invalid' || b.error === 'please check this' ? t.invalid : t.failed;

  const prepareNonce = async (store: Any) => { try { const r = await post(store, '/auth/nonce', {}); readyNonce = typeof r.body.nonce === 'string' ? r.body.nonce : null; } catch (e) { if ((e as { code?: string })?.code === 'bake') throw e; } };
  // A session token from any sign-in: kept, unless two-step sign-in still needs the authenticator's code.
  const afterToken = async (store: Any, token: unknown) => {
    if (typeof token !== 'string') return { ok: false, error: t.failed, url: '', message: '' };
    store.set('session', token);
    const me = await get(store, '/auth/me');
    if (me.status === 200 && me.body.twoStep === 'needed') { store.forget('session'); store.set('pending', token); return { ok: false, error: t.twoStep, url: '', message: '' }; }
    if (me.status === 200 && me.body.error === 'not_invited') { store.forget('session'); return { ok: false, error: t.notInvited, url: '', message: '' }; }
    return { ok: true, error: '', url: '', message: '' };
  };
  const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
  const sources: Record<string, (args: Any[], store: Any, storage: Any) => Promise<Any>> = {
    // A picked photo or PDF goes to the app's own /api/upload, as the web page sends it; its address fills the field.
    upload: async ([key, path, type, name], store, storage) => {
      const form = String(key).split('/')[0];
      try {
        // An iPhone converts HEIC to JPEG in the picker (the file keeps its .HEIC name, so only the type
        // counts); a Mac hands HEIC over as it is, which the store refuses.
        if (/^image\/hei[cf]$/i.test(String(type))) return { key, form, url: '', name: '', error: t.jpegOnly };
        const kind = UPLOAD_TYPES.includes(String(type)) ? String(type) : /\.pdf$/i.test(String(name)) ? 'application/pdf' : /\.png$/i.test(String(name)) ? 'image/png' : 'image/jpeg';
        const bytes = new Uint8Array(await storage.fs.readFile(path));
        if (bytes.byteLength > 10 * 1024 * 1024) return { key, form, url: '', name: '', error: t.tooBig };
        const h = headers(store); h['content-type'] = kind;
        const res: Any = await fetch(`${API}/api/upload`, { method: 'POST', headers: h, body: bytes, exactTimeout: 60000 } as Any);
        const b = (await res.json().catch(() => ({}))) as Any;
        // Choony's hosted file store answers { url, type, size }; the local preview adds ok. A url is success.
        if (res.status >= 400 || typeof b.url !== 'string' || !b.url) return { key, form, url: '', name: '', error: b.error === 'sign_in' ? t.signIn : res.status === 413 ? t.tooBig : t.uploadFailed };
        const shown = String(name || 'photo'), sent = kind === 'image/jpeg' ? shown.replace(/\.hei[cf]$/i, '.jpg') : shown;
        return { key, form, url: b.url, name: sent, error: '' };
      } catch (e) { if ((e as { code?: string })?.code === 'bake') throw e; return { key, form, url: '', name: '', error: t.offline }; }
    },
    loadApp: (args, store) => loadApp(args, store),
    // Sign-in step one: an emailed code (the preview signs in without one).
    askCode: async ([email, name], store) => {
      try {
        const r = await post(store, '/auth/start', { email, name, client: 'native', lang });
        return r.body.ok ? { ok: true, error: '', url: '', message: '' } : { ok: false, error: r.body.error === 'bad_email' ? t.badEmail : r.body.error === 'bad_name' ? t.badName : r.body.error === 'too_many' ? t.tooMany : r.body.error === 'not_invited' ? t.notInvited : t.mailFailed, url: '', message: '' };
      } catch (e) { return offline(e); }
    },
    // Step two: the code gives the session, kept in the secure store.
    // With two-step sign-in on, the emailed code gives a session that still needs the authenticator's
    // six-digit code: it waits in the store, and the same code box takes the six digits next.
    signIn: async ([email, name, code], store) => {
      try {
        const typed = String(code || '').replace(/\s+/g, '');
        if (store.get('pending') && /^\d{6}$/.test(typed)) {
          store.set('session', store.get('pending'));
          const v = await post(store, '/auth/2fa/verify', { code: typed });
          if (!v.body.ok || typeof v.body.token !== 'string') { store.forget('session'); return { ok: false, error: v.body.error === 'too_many' ? t.tooMany : t.badTwoStep, url: '', message: '' }; }
          store.forget('pending'); store.set('session', v.body.token);
          return { ok: true, error: '', url: '', message: '' };
        }
        const r = await post(store, '/auth/code', { email, name, code });
        if (!r.body.ok || typeof r.body.token !== 'string') return { ok: false, error: r.body.error === 'too_many' ? t.tooMany : r.body.error === 'not_invited' ? t.notInvited : t.badCode, url: '', message: '' };
        store.set('session', r.body.token);
        const me = await get(store, '/auth/me');
        if (me.status === 200 && me.body.twoStep === 'needed') { store.forget('session'); store.set('pending', r.body.token); return { ok: false, error: t.twoStep, url: '', message: '' }; }
        if (me.status === 200 && me.body.error === 'not_invited') { store.forget('session'); return { ok: false, error: t.notInvited, url: '', message: '' }; }
        return { ok: true, error: '', url: '', message: '' };
      } catch (e) { return offline(e); }
    },
    // Sign in with Apple (the system sheet; the app's server checks Apple's token against this app's bundle id)
    // or Google (Choony's sign-in service in the system browser, back with the same code an email would carry).
    // This phone's push token, kept by the app's server for this person (Choony's backend sends with Apple).
    registerPush: async ([sub], store) => {
      try {
        const a = sub?.apple, g = sub?.android;
        if (!a?.deviceToken && !g?.token) return { ok: false, error: t.pushFailed, url: '', message: '' };
        const r = await post(store, '/api/push', a?.deviceToken ? { apns: { token: a.deviceToken, bundle: String(a.appId || '').replace(/^[A-Z0-9]{10}\./, ''), env: a.environment || 'production' } } : { android: { token: g.token, app: String(g.appId || '') } });
        if (r.body.ok) store.set('push-token', a?.deviceToken ? String(a.deviceToken).toLowerCase() : String(g.token));
        return r.body.ok ? { ok: true, error: '', url: '', message: '' } : { ok: false, error: t.pushFailed, url: '', message: '' };
      } catch (e) { return offline(e); }
    },
    // Notifications off for this phone: the app's server forgets its token (the system permission stays as it was).
    unregisterPush: async (_args, store) => {
      try {
        const tok = String(store.get('push-token') || '');
        if (tok) await post(store, '/api/push', /^[0-9a-f]{64,200}$/.test(tok) ? { off: true, apns: { token: tok } } : { off: true, android: { token: tok } });
        store.forget('push-token');
        return { ok: true, error: '', url: '', message: '' };
      } catch (e) { return offline(e); }
    },
    signInWith: async ([provider], store) => {
      if (!siw) return { ok: false, error: t.failed, url: '', message: '' };
      try {
        if (provider === 'apple') {
          const nonce = readyNonce;
          if (!nonce) { await prepareNonce(store); return { ok: false, error: t.tryAgain, url: '', message: '' }; }
          readyNonce = null;
          let cred: Any;
          try { cred = await siw.credentials.get({ identity: { mode: 'active', providers: [{ configURL: 'https://appleid.apple.com', clientId: siw.bundleId, params: { nonce } }] } }); }
          catch (e) { await prepareNonce(store); return { ok: false, error: ['NetworkError', 'NotAllowedError', 'AbortError'].includes(String((e as Any)?.name)) ? t.cancelledSignIn : t.failed, url: '', message: '' }; }
          const u = cred?.token?.user, nm = [u?.name?.firstName, u?.name?.lastName].filter(Boolean).join(' ');
          const r = await post(store, '/auth/apple', { token: cred?.token?.authorization?.id_token ?? '', nonce, name: nm });
          await prepareNonce(store);
          if (!r.body.ok) return { ok: false, error: r.body.error === 'not_invited' ? t.notInvited : t.failed, url: '', message: '' };
          return afterToken(store, r.body.token);
        }
        if (provider === 'google' && M.signInVia) {
          const state = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62]).join('');
          let back: URL;
          // The app's own address when its server offers it (the phone's prompt then names this app), else the service.
          const start = M.signInPath ? `${API}${M.signInPath}?provider=google&client=native&state=${state}&lang=${lang}` : `${M.signInVia}&provider=google&client=native&state=${state}&lang=${lang}`;
          try { back = new URL(await siw.openAuthSession(start, { callback: siw.authCallback(), state })); }
          catch (e) { const n = String((e as Any)?.name ?? ''); return { ok: false, error: n === 'AbortError' ? t.cancelledSignIn : `${t.failed} (${n || 'error'})`, url: '', message: '' }; }
          const q = back.searchParams;
          if (q.get('error') || !q.get('c')) return { ok: false, error: q.get('error') === 'not_verified' ? t.failed : t.cancelledSignIn, url: '', message: '' };
          const r = await post(store, '/auth/code', { email: q.get('e'), name: q.get('n'), code: q.get('c') });
          if (!r.body.ok) return { ok: false, error: r.body.error === 'not_invited' ? t.notInvited : t.failed, url: '', message: '' };
          return afterToken(store, r.body.token);
        }
        return { ok: false, error: t.failed, url: '', message: '' };
      } catch (e) { return offline(e); }
    },
    // Bought on the App Store and not yet delivered: each goes to the app's server with its signed
    // transaction; once the app has it (or refused it), the purchase is finished so it is never sent twice.
    deliver: async (_args, store) => {
      if (!purchases) return { ok: true, error: '', url: '', message: '' };
      const said: string[] = [], failed: string[] = [];
      for (const p of await purchases.unfinishedPurchases()) {
        if (p.purchaseState !== 'purchased') continue;
        const all = (() => { try { return JSON.parse(store.get('iap') || '{}'); } catch { return {}; } })(), pend = all[p.itemId];
        if (!pend) continue;
        try {
          const r = await post(store, `/api/iap/${pend.command}`, { ...pend.body, jws: p.apple?.jwsRepresentation ?? null });
          if (r.body.ok || r.body.refused) {
            await purchases.consume({ purchaseToken: p.purchaseToken });
            delete all[p.itemId]; if (Object.keys(all).length) store.set('iap', JSON.stringify(all)); else store.forget('iap');
            (r.body.ok ? said : failed).push(r.body.ok ? pend.done : explain(r.body));
          } else failed.push(explain(r.body));
        } catch (e) { if ((e as { code?: string })?.code === 'bake') throw e; failed.push(t.offline); }
      }
      return failed.length ? { ok: false, error: failed.join(' '), url: '', message: '' } : { ok: true, error: '', url: '', message: said.join(' ') };
    },
    // Manage on the web: a signed-in person gets a one-minute link that opens the page signed in; anyone
    // else (or when the server cannot be reached) gets the plain address.
    handoff: async ([web], store) => {
      const base = String(web || API).replace(/\/$/, '');
      if (store.get('session')) {
        try { const r = await post(store, '/auth/handoff', {}); if (r.body.ok && typeof r.body.path === 'string' && r.body.path.startsWith('/auth/enter?')) return { ok: true, error: '', url: base + r.body.path, message: '' }; }
        catch (e) { if ((e as { code?: string })?.code === 'bake') throw e; }
      }
      return { ok: true, error: '', url: base, message: '' };
    },
    signOut: async (_args, store) => { store.forget('session'); store.forget('pending'); ME = { signedIn: false }; return { ok: true, error: '', url: '', message: '' }; },
    submit: async ([key, drafts], store) => {
      const form = FORMS.get(key); if (!form) return { ok: false, error: t.failed, url: '', message: '' };
      // The app's own screens: a ticket page or calendar file to open, and check-in at the door.
      if (form.command === '__open') return { ok: true, error: '', url: String(form.url), message: '' };
      if (form.command === '__admit' || form.command === '__checkin') {
        const code = form.command === '__admit' ? form.code : String((drafts || []).find((d: Any) => d.key === `${key}/code`)?.value ?? '').trim();
        if (!code) return { ok: false, error: `${t.fill}: ${t.ticketCode}`, url: '', message: '' };
        try {
          const r = await post(store, '/api/checkin', { code });
          if (r.body.ok) return { ok: true, error: '', url: '', message: t.admittedAs.replace('{who}', String(r.body.who)) };
          return { ok: false, error: r.body.error === 'already_in' ? `${t.alreadyIn}: ${r.body.who ?? ''}` : r.body.error === 'not_a_ticket' ? t.notTicket : explain(r.body), url: '', message: '' };
        } catch (e) { return offline(e); }
      }
      const b = bodyOf(form, drafts || [], key); if (b.error) return { ok: false, error: b.error, url: '', message: '' };
      try {
        const body = { ...b.body, lang };
        // Sold in the app (guideline 3.1.1): on a native device Apple takes the payment; the view asks for it,
        // and delivery (deliver) sends the signed transaction with these fields once it is bought.
        const product = (M?.iap || {})[form.command];
        if (product && purchases && typeof exactHost === 'function' && exactHost() === 'native') {
          // Pending purchases are one granted store name ("iap"), a map by product id.
          const pending = (() => { try { return JSON.parse(store.get('iap') || '{}'); } catch { return {}; } })();
          pending[product] = { command: form.command, body, done: form.done || t.done };
          store.set('iap', JSON.stringify(pending));
          return { ok: true, error: '', url: '', message: '', iap: String(product) };
        }
        if (priceOf(form.command)) {
          const r = await post(store, `/api/pay/${form.command}`, body);
          if (r.body.url) return { ok: true, error: '', url: String(r.body.url), message: '' };
          if (r.body.ok && r.body.free) return { ok: true, error: '', url: '', message: `${(form.done || t.done).replace(/([^.!?])$/, '$1.')} ${t.freeWithCode}` };
          if (r.body.ok && r.body.paid) return { ok: true, error: '', url: '', message: `${(form.done || t.done).replace(/([^.!?])$/, '$1.')} ${t.testPaid}: ${cash(r.body.paid.amount, String(r.body.paid.currency).toUpperCase())}.` };
          return { ok: false, error: explain(r.body), url: '', message: '' };
        }
        const r = await post(store, `/api/cmd/${form.command}`, body);
        return r.body.ok ? { ok: true, error: '', url: '', message: r.body.made ? t.made.replace('{n}', String(r.body.made)) : form.done || t.done } : { ok: false, error: explain(r.body), url: '', message: '' };
      } catch (e) { return offline(e); }
    },
  };
  // Every reply the view reads as a Reply carries iap (empty unless the App Store should take over).
  const REPLY = new Set(['askCode', 'signIn', 'signInWith', 'signOut', 'submit', 'deliver', 'handoff', 'registerPush', 'unregisterPush']);
  return (source: string, args: Any[], store: Any, storage?: Any) => REPLY.has(source)
    ? sources[source]!(args, store, storage).then((r: Any) => ({ iap: '', ...r }))
    : sources[source]!(args, store, storage);
}
