import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export const ClassId = Schema.String.pipe(Schema.brand("ClassId"));

// One seat per person per class: the seat's key is the pair. Never join text in keyOf.
export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b]);
}

export class ClassFull extends Domain.Rejection("ClassFull") {}
export class AlreadyIn extends Domain.Rejection("AlreadyIn") {}
export class NotIn extends Domain.Rejection("NotIn") {}
export class NotScheduledYet extends Domain.Rejection("NotScheduledYet") {}

export class ClassScheduled extends Domain.Event("ClassScheduled", { seats: Schema.Int }) {}
export class SeatTaken extends Domain.Event("SeatTaken", { by: Schema.String }) {}
export class SeatFreed extends Domain.Event("SeatFreed", { by: Schema.String }) {}
export class SeatHeld extends Domain.Event("SeatHeld", { classId: Schema.String, by: Schema.String }) {}
export class SeatLet extends Domain.Event("SeatLet", { by: Schema.String }) {}

export class ScheduleClass extends Domain.Command("ScheduleClass", {
  input: { classId: ClassId, seats: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 })) },
  events: [ClassScheduled], rejects: [],
}) {}
export class TakeSeat extends Domain.Command("TakeSeat", {
  input: { classId: ClassId, by: Schema.String }, events: [SeatTaken, SeatHeld], rejects: [ClassFull, AlreadyIn, NotScheduledYet],
}) {}
export class FreeSeat extends Domain.Command("FreeSeat", {
  input: { classId: ClassId, by: Schema.String }, events: [SeatFreed, SeatLet], rejects: [NotIn, NotScheduledYet],
}) {}

// The class holds a count, not a list of people: then its rules are proved for every case.
export class GroupClass extends Domain.Aggregate("GroupClass", {
  id: ClassId,
  state: Schema.Union([
    Schema.TaggedStruct("Draft", {}),
    Schema.TaggedStruct("Open", { seats: Schema.Int, taken: Schema.Int }),
  ]),
  initial: { _tag: "Draft" },
  commands: [ScheduleClass],
  events: [SeatTaken, SeatFreed],
  keyOf: (cmd) => cmd.classId,
  invariants: {
    NeverOverbooked: (s) => s._tag !== "Open" || (s.taken >= 0 && s.taken <= s.seats),
  },
  decide: {
    ScheduleClass: (s, cmd) => (s._tag === "Open" ? [] : [new ClassScheduled({ seats: cmd.seats })]),
  },
  evolve: {
    ClassScheduled: (_, e) => ({ _tag: "Open" as const, seats: e.seats, taken: 0 }),
    SeatTaken: (s) => (s._tag === "Open" ? { ...s, taken: s.taken + 1 } : s),
    SeatFreed: (s) => (s._tag === "Open" ? { ...s, taken: s.taken - 1 } : s),
  },
}) {}

// One record per person per class: "nobody holds two seats" is its key.
export class Seat extends Domain.Aggregate("Seat", {
  id: Schema.String,
  state: Schema.Union([
    Schema.TaggedStruct("Free", {}),
    Schema.TaggedStruct("Held", { classId: Schema.String, by: Schema.String }),
  ]),
  initial: { _tag: "Free" },
  events: [SeatHeld, SeatLet],
  evolve: {
    SeatHeld: (_, e) => ({ _tag: "Held" as const, classId: e.classId, by: e.by }),
    SeatLet: () => ({ _tag: "Free" as const }),
  },
}) {}

export class Taking extends Domain.Decision(TakeSeat, {
  reads: { groupClass: GroupClass, seat: Seat },
  keyOf: (cmd) => ({ groupClass: cmd.classId, seat: pairKey(cmd.classId, cmd.by) }),
  decide: ({ groupClass, seat }, cmd) => {
    const s = groupClass.state;
    if (s._tag !== "Open") return new NotScheduledYet();
    if (seat.state._tag === "Held") return new AlreadyIn();
    if (s.taken >= s.seats) return new ClassFull();
    return [groupClass.record(new SeatTaken({ by: cmd.by })), seat.record(new SeatHeld({ classId: cmd.classId, by: cmd.by }))];
  },
  transitions: {
    ATakenSeatFillsOnePlace: ({ before, after, events }) =>
      events.length === 0 || before.groupClass._tag !== "Open" || after.groupClass._tag !== "Open" || after.groupClass.taken === before.groupClass.taken + 1,
  },
}) {}

export class Freeing extends Domain.Decision(FreeSeat, {
  reads: { groupClass: GroupClass, seat: Seat },
  keyOf: (cmd) => ({ groupClass: cmd.classId, seat: pairKey(cmd.classId, cmd.by) }),
  decide: ({ groupClass, seat }, cmd) => {
    const s = groupClass.state;
    if (s._tag !== "Open") return new NotScheduledYet();
    // Check the stored parts, not only the key, and never let the count go below zero.
    if (seat.state._tag !== "Held" || seat.state.classId !== cmd.classId || seat.state.by !== cmd.by || s.taken <= 0) return new NotIn();
    return [groupClass.record(new SeatFreed({ by: cmd.by })), seat.record(new SeatLet({ by: cmd.by }))];
  },
}) {}

// A directory view: one row per class, kept by folding the class events. The app's screens list it.
const ClassRow = Schema.Struct({ classId: Schema.String, seats: Schema.Int, taken: Schema.Int });
export class Classes extends Domain.View("Classes", {
  from: [GroupClass],
  key: Schema.Literal("all"),
  keyOf: { GroupClass: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(ClassRow) }),
  initial: { items: [] },
  evolve: {
    ClassScheduled: (v, e, ctx) => ({ items: [...v.items.filter((i) => i.classId !== ctx.source.id), { classId: ctx.source.id, seats: e.seats, taken: 0 }] }),
    SeatTaken: (v, _e, ctx) => ({ items: v.items.map((i) => (i.classId === ctx.source.id ? { ...i, taken: i.taken + 1 } : i)) }),
    SeatFreed: (v, _e, ctx) => ({ items: v.items.map((i) => (i.classId === ctx.source.id ? { ...i, taken: Math.max(0, i.taken - 1) } : i)) }),
  },
}) {}

export class App extends Domain.Model("App", {
  aggregates: [GroupClass, Seat],
  decisions: [Taking, Freeing],
  views: [Classes],
  sometimes: {
    AClassCanFillUp: (app) =>
      app.GroupClass.some((c) => c.state._tag === "Open" && c.state.taken === c.state.seats),
  },
}) {}
