import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export const ClassId = Schema.String.pipe(Schema.brand("ClassId"));

export class ClassFull extends Domain.Rejection("ClassFull") {}
export class AlreadyIn extends Domain.Rejection("AlreadyIn") {}
export class NotIn extends Domain.Rejection("NotIn") {}
export class NotScheduledYet extends Domain.Rejection("NotScheduledYet") {}

export class ClassScheduled extends Domain.Event("ClassScheduled", { seats: Schema.Int }) {}
export class SeatTaken extends Domain.Event("SeatTaken", { by: Schema.String }) {}
export class SeatFreed extends Domain.Event("SeatFreed", { by: Schema.String }) {}

export class ScheduleClass extends Domain.Command("ScheduleClass", {
  input: { classId: ClassId, seats: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 })) },
  events: [ClassScheduled], rejects: [],
}) {}
export class TakeSeat extends Domain.Command("TakeSeat", {
  input: { classId: ClassId, by: Schema.String }, events: [SeatTaken], rejects: [ClassFull, AlreadyIn, NotScheduledYet],
}) {}
export class FreeSeat extends Domain.Command("FreeSeat", {
  input: { classId: ClassId, by: Schema.String }, events: [SeatFreed], rejects: [NotIn, NotScheduledYet],
}) {}

const State = Schema.Union([
  Schema.TaggedStruct("Draft", {}),
  Schema.TaggedStruct("Open", { seats: Schema.Int, people: Schema.Array(Schema.String) }),
]);

export class GroupClass extends Domain.Aggregate("GroupClass", {
  id: ClassId,
  state: State,
  initial: { _tag: "Draft" },
  commands: [ScheduleClass, TakeSeat, FreeSeat],
  keyOf: (cmd) => cmd.classId,
  invariants: {
    NeverOverbooked: (s) => s._tag !== "Open" || s.people.length <= s.seats,
    NobodyTwice: (s) => s._tag !== "Open" || new Set(s.people).size === s.people.length,
  },
  decide: {
    ScheduleClass: (s, cmd) => (s._tag === "Open" ? [] : [new ClassScheduled({ seats: cmd.seats })]),
    TakeSeat: (s, cmd) =>
      s._tag !== "Open" ? new NotScheduledYet()
        : s.people.includes(cmd.by) ? new AlreadyIn()
        : s.people.length >= s.seats ? new ClassFull()
        : [new SeatTaken({ by: cmd.by })],
    FreeSeat: (s, cmd) =>
      s._tag !== "Open" ? new NotScheduledYet()
        : !s.people.includes(cmd.by) ? new NotIn()
        : [new SeatFreed({ by: cmd.by })],
  },
  evolve: {
    ClassScheduled: (_, e) => ({ _tag: "Open" as const, seats: e.seats, people: [] as ReadonlyArray<string> }),
    SeatTaken: (s, e) => (s._tag === "Open" ? { ...s, people: [...s.people, e.by] } : s),
    SeatFreed: (s, e) => (s._tag === "Open" ? { ...s, people: s.people.filter((p) => p !== e.by) } : s),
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
  aggregates: [GroupClass],
  views: [Classes],
  sometimes: {
    AClassCanFillUp: (app) =>
      app.GroupClass.some((c) => c.state._tag === "Open" && c.state.seats > 0 && c.state.people.length === c.state.seats),
  },
}) {}
