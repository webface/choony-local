// Fixed by Proofbox: the model's shape as data (commands, their fields; views, their keys and state).
// Used by the UI gate to check ui/app.json, and by the Worker for its manifest.
import * as Schema from "effect/Schema";

type Field = { name: string; type: string; optional: boolean; enum?: unknown[]; min?: number; max?: number; maxLength?: number };

function resolve(doc: any, node: any): any {
  let n = node;
  for (let i = 0; i < 10 && n && n.$ref; i++) n = (doc.definitions ?? doc.$defs ?? {})[String(n.$ref).split("/").pop()!];
  if (n?.allOf) n = Object.assign({}, ...n.allOf.map((x: any) => resolve(doc, x)));
  return n ?? {};
}
function typeOf(doc: any, node: any): Omit<Field, "name" | "optional"> {
  const n = resolve(doc, node);
  const one = n.anyOf ?? n.oneOf;
  if (n.enum) return { type: "enum", enum: n.enum };
  if (one) {
    if (one.every((x: any) => "const" in x || x.enum)) return { type: "enum", enum: one.flatMap((x: any) => x.enum ?? [x.const]) };
    const num = one.find((x: any) => x.type === "integer" || x.type === "number");
    if (num) return { type: num.type, min: num.minimum, max: num.maximum };
    const nonNull = one.filter((x: any) => x.type !== "null");
    if (nonNull.length === 1) return typeOf(doc, nonNull[0]);
  }
  if (n.type === "array") return { type: "array" };
  if (n.type === "object") return { type: "object" };
  return { type: n.type ?? "unknown", min: n.minimum, max: n.maximum, ...(typeof n.maxLength === "number" ? { maxLength: n.maxLength } : {}) };
}
export function fieldsOf(schema: any): Field[] {
  const doc: any = Schema.toJsonSchemaDocument(schema);
  const root = resolve(doc, doc.schema ?? doc);
  const req = new Set(root.required ?? []);
  return Object.entries(root.properties ?? {}).filter(([k]) => k !== "_tag").map(([name, p]) => ({ name, optional: !req.has(name), ...typeOf(doc, p) }));
}
// For a view state: the fields of each array of rows (what a list can show), and the plain fields.
export function stateShape(schema: any) {
  const doc: any = Schema.toJsonSchemaDocument(schema);
  const root = resolve(doc, doc.schema ?? doc);
  const lists: Record<string, Field[]> = {}, plain: Field[] = [];
  for (const [name, p] of Object.entries<any>(root.properties ?? {})) {
    const n = resolve(doc, p);
    if (n.type === "array") {
      const item = resolve(doc, n.items ?? {});
      const req = new Set(item.required ?? []);
      lists[name] = Object.entries(item.properties ?? {}).map(([f, q]) => ({ name: f, optional: !req.has(f), ...typeOf(doc, q) }));
    } else plain.push({ name, optional: !(root.required ?? []).includes(name), ...typeOf(doc, p) });
  }
  return { lists, plain };
}

export function shapeOf(App: any) {
  const commands = (App.commands ?? []).map((c: any) => ({
    tag: c.tag ?? c.identifier, fields: fieldsOf(c),
    rejects: (c.rejects ?? []).map((r: any) => r.identifier ?? r.name), events: (c.events ?? []).map((e: any) => e.identifier ?? e.name),
  }));
  const views = (App.views ?? []).map((v: any) => {
    const d = typeof v.definition === "function" ? v.definition() : v.definition ?? {};
    const keyDoc: any = d.key && Schema.isSchema?.(d.key) ? Schema.toJsonSchemaDocument(d.key) : null;
    const keyRoot = keyDoc ? resolve(keyDoc, keyDoc.schema ?? keyDoc) : null;
    const constKey = keyRoot && ("const" in keyRoot ? keyRoot.const : keyRoot.enum?.length === 1 ? keyRoot.enum[0] : undefined);
    return { name: v.viewName ?? v.identifier ?? v.name, constKey: constKey ?? null, state: d.state ? stateShape(d.state) : { lists: {}, plain: [] } };
  });
  return { commands, views };
}
