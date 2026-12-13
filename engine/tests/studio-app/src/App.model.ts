import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

// A test app for what an app does by itself: classes with a start time, bookings that close two hours
// before, cancelling with the money back until a day before, a waitlist that fills a freed seat, a
// monthly membership with credits, and a timer that closes classes once they start.
export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b]);
}
const HOUR = 3600000;
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60));
const Time = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export class NoSuchClass extends Domain.Rejection("NoSuchClass") {}
export class AlreadyAdded extends Domain.Rejection("AlreadyAdded") {}
export class BookingClosed extends Domain.Rejection("BookingClosed") {}
export class ClassFull extends Domain.Rejection("ClassFull") {}
export class AlreadyBooked extends Domain.Rejection("AlreadyBooked") {}
export class NotBooked extends Domain.Rejection("NotBooked") {}
export class TooLateToCancel extends Domain.Rejection("TooLateToCancel") {}
export class SeatsLeft extends Domain.Rejection("SeatsLeft") {}
export class AlreadyWaiting extends Domain.Rejection("AlreadyWaiting") {}
export class NobodyWaiting extends Domain.Rejection("NobodyWaiting") {}
export class NotStartedYet extends Domain.Rejection("NotStartedYet") {}
export class AlreadyMember extends Domain.Rejection("AlreadyMember") {}
export class NotMember extends Domain.Rejection("NotMember") {}
export class NoCredits extends Domain.Rejection("NoCredits") {}
export class NotLateYet extends Domain.Rejection("NotLateYet") {}

export class ClassAdded extends Domain.Event("ClassAdded", { name: Schema.String, startsAt: Schema.Int, seats: Schema.Int }) {}
export class ClassClosed extends Domain.Event("ClassClosed", {}) {}
export class SeatTaken extends Domain.Event("SeatTaken", { by: Schema.String }) {}
export class SeatFreed extends Domain.Event("SeatFreed", { by: Schema.String }) {}
export class SeatHeld extends Domain.Event("SeatHeld", { classId: Schema.String, by: Schema.String }) {}
export class SeatLet extends Domain.Event("SeatLet", { classId: Schema.String, by: Schema.String }) {}
export class WaitJoined extends Domain.Event("WaitJoined", { classId: Schema.String, who: Schema.String }) {}
export class WaitLeft extends Domain.Event("WaitLeft", { classId: Schema.String, who: Schema.String }) {}
export class Joined extends Domain.Event("Joined", { credits: Schema.Int }) {}
export class Ended extends Domain.Event("Ended", {}) {}
export class CreditsAdded extends Domain.Event("CreditsAdded", { credits: Schema.Int }) {}
export class CreditUsed extends Domain.Event("CreditUsed", {}) {}

export class AddClass extends Domain.Command("AddClass", { input: { classId: Id, name: Id, startsAt: Time, seats: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 })) }, events: [ClassAdded], rejects: [AlreadyAdded] }) {}
export class CloseStarted extends Domain.Command("CloseStarted", { input: { classId: Id, now: Time }, events: [ClassClosed], rejects: [NoSuchClass, NotStartedYet] }) {}
export class Book extends Domain.Command("Book", { input: { classId: Id, by: Id, at: Time }, events: [SeatTaken, SeatHeld], rejects: [NoSuchClass, BookingClosed, AlreadyBooked, ClassFull] }) {}
export class BookWithCredit extends Domain.Command("BookWithCredit", { input: { classId: Id, by: Id, at: Time }, events: [SeatTaken, SeatHeld, CreditUsed], rejects: [NoSuchClass, BookingClosed, AlreadyBooked, ClassFull, NotMember, NoCredits] }) {}
export class Cancel extends Domain.Command("Cancel", { input: { classId: Id, by: Id, at: Time }, events: [SeatFreed, SeatLet], rejects: [NoSuchClass, NotBooked, TooLateToCancel] }) {}
// Inside the last day the seat can still be given up, for half the money back (the screen keeps the fee).
export class CancelLate extends Domain.Command("CancelLate", { input: { classId: Id, by: Id, at: Time }, events: [SeatFreed, SeatLet], rejects: [NoSuchClass, NotBooked, NotLateYet, BookingClosed] }) {}
export class Wait extends Domain.Command("Wait", { input: { classId: Id, who: Id }, events: [WaitJoined], rejects: [NoSuchClass, SeatsLeft, AlreadyWaiting, AlreadyBooked] }) {}
export class SeatFromWaitlist extends Domain.Command("SeatFromWaitlist", { input: { classId: Id, who: Id }, events: [SeatTaken, SeatHeld, WaitLeft], rejects: [NoSuchClass, NobodyWaiting, ClassFull] }) {}
export class Join extends Domain.Command("Join", { input: { by: Id }, events: [Joined], rejects: [AlreadyMember] }) {}
export class EndMembership extends Domain.Command("EndMembership", { input: { by: Id }, events: [Ended], rejects: [NotMember] }) {}
export class AddCredits extends Domain.Command("AddCredits", { input: { by: Id }, events: [CreditsAdded], rejects: [NotMember] }) {}

export class Klass extends Domain.Aggregate("Klass", {
  id: Schema.String,
  state: Schema.Union([
    Schema.TaggedStruct("None", {}),
    Schema.TaggedStruct("Open", { name: Schema.String, startsAt: Schema.Int, seats: Schema.Int, taken: Schema.Int, closed: Schema.Boolean }),
  ]),
  initial: { _tag: "None" },
  commands: [AddClass, CloseStarted],
  events: [SeatTaken, SeatFreed],
  keyOf: (cmd) => cmd.classId,
  invariants: { NeverOverbooked: (s) => s._tag !== "Open" || (s.taken >= 0 && s.taken <= s.seats) },
  decide: {
    AddClass: (s, cmd) => (s._tag === "Open" ? new AlreadyAdded() : [new ClassAdded({ name: cmd.name, startsAt: cmd.startsAt, seats: cmd.seats })]),
    CloseStarted: (s, cmd) => (s._tag !== "Open" ? new NoSuchClass() : s.closed ? [] : cmd.now < s.startsAt ? new NotStartedYet() : [new ClassClosed({})]),
  },
  evolve: {
    ClassAdded: (_, e) => ({ _tag: "Open" as const, name: e.name, startsAt: e.startsAt, seats: e.seats, taken: 0, closed: false }),
    ClassClosed: (s) => (s._tag === "Open" ? { ...s, closed: true } : s),
    SeatTaken: (s) => (s._tag === "Open" ? { ...s, taken: s.taken + 1 } : s),
    SeatFreed: (s) => (s._tag === "Open" ? { ...s, taken: s.taken - 1 } : s),
  },
}) {}

export class Seat extends Domain.Aggregate("Seat", {
  id: Schema.String,
  state: Schema.Union([Schema.TaggedStruct("Free", {}), Schema.TaggedStruct("Held", { classId: Schema.String, by: Schema.String })]),
  initial: { _tag: "Free" },
  events: [SeatHeld, SeatLet],
  evolve: { SeatHeld: (_, e) => ({ _tag: "Held" as const, classId: e.classId, by: e.by }), SeatLet: () => ({ _tag: "Free" as const }) },
}) {}

export class WaitSpot extends Domain.Aggregate("WaitSpot", {
  id: Schema.String,
  state: Schema.Union([Schema.TaggedStruct("Out", {}), Schema.TaggedStruct("In", { classId: Schema.String, who: Schema.String })]),
  initial: { _tag: "Out" },
  events: [WaitJoined, WaitLeft],
  evolve: { WaitJoined: (_, e) => ({ _tag: "In" as const, classId: e.classId, who: e.who }), WaitLeft: () => ({ _tag: "Out" as const }) },
}) {}

export class Member extends Domain.Aggregate("Member", {
  id: Schema.String,
  state: Schema.Union([Schema.TaggedStruct("Out", {}), Schema.TaggedStruct("Active", { credits: Schema.Int })]),
  initial: { _tag: "Out" },
  commands: [Join, EndMembership, AddCredits],
  events: [CreditUsed],
  keyOf: (cmd) => cmd.by,
  invariants: { CreditsNeverNegative: (s) => s._tag !== "Active" || s.credits >= 0 },
  decide: {
    Join: (s) => (s._tag === "Active" ? new AlreadyMember() : [new Joined({ credits: 4 })]),
    EndMembership: (s) => (s._tag !== "Active" ? new NotMember() : [new Ended({})]),
    AddCredits: (s) => (s._tag !== "Active" ? new NotMember() : [new CreditsAdded({ credits: 4 })]),
  },
  evolve: {
    Joined: (_, e) => ({ _tag: "Active" as const, credits: e.credits }),
    Ended: () => ({ _tag: "Out" as const }),
    CreditsAdded: (s, e) => (s._tag === "Active" ? { credits: s.credits + e.credits, _tag: "Active" as const } : s),
    CreditUsed: (s) => (s._tag === "Active" ? { credits: s.credits - 1, _tag: "Active" as const } : s),
  },
}) {}

// Booking closes two hours before the class starts, judged on the server's clock ("at" is filled by it).
const open = (s: any, at: number) => s._tag === "Open" && !s.closed && at < s.startsAt - 2 * HOUR;

export class Booking extends Domain.Decision(Book, {
  reads: { klass: Klass, seat: Seat },
  keyOf: (cmd) => ({ klass: cmd.classId, seat: pairKey(cmd.classId, cmd.by) }),
  decide: ({ klass, seat }, cmd) => {
    const s = klass.state;
    if (s._tag !== "Open") return new NoSuchClass();
    if (s.closed || cmd.at >= s.startsAt - 2 * HOUR) return new BookingClosed();
    if (seat.state._tag === "Held") return new AlreadyBooked();
    if (s.taken >= s.seats) return new ClassFull();
    return [klass.record(new SeatTaken({ by: cmd.by })), seat.record(new SeatHeld({ classId: cmd.classId, by: cmd.by }))];
  },
}) {}

export class CreditBooking extends Domain.Decision(BookWithCredit, {
  reads: { klass: Klass, seat: Seat, member: Member },
  keyOf: (cmd) => ({ klass: cmd.classId, seat: pairKey(cmd.classId, cmd.by), member: cmd.by }),
  decide: ({ klass, seat, member }, cmd) => {
    const s = klass.state, m = member.state;
    if (s._tag !== "Open") return new NoSuchClass();
    if (!open(s, cmd.at)) return new BookingClosed();
    if (seat.state._tag === "Held") return new AlreadyBooked();
    if (s.taken >= s.seats) return new ClassFull();
    if (m._tag !== "Active") return new NotMember();
    if (m.credits <= 0) return new NoCredits();
    return [klass.record(new SeatTaken({ by: cmd.by })), seat.record(new SeatHeld({ classId: cmd.classId, by: cmd.by })), member.record(new CreditUsed({}))];
  },
}) {}

// Cancelling is allowed until a day before; the server refunds the payment when it goes through.
export class Cancelling extends Domain.Decision(Cancel, {
  reads: { klass: Klass, seat: Seat },
  keyOf: (cmd) => ({ klass: cmd.classId, seat: pairKey(cmd.classId, cmd.by) }),
  decide: ({ klass, seat }, cmd) => {
    const s = klass.state;
    if (s._tag !== "Open") return new NoSuchClass();
    if (seat.state._tag !== "Held" || seat.state.classId !== cmd.classId || seat.state.by !== cmd.by || s.taken <= 0) return new NotBooked();
    if (cmd.at >= s.startsAt - 24 * HOUR) return new TooLateToCancel();
    return [klass.record(new SeatFreed({ by: cmd.by })), seat.record(new SeatLet({ classId: cmd.classId, by: cmd.by }))];
  },
}) {}

export class LateCancelling extends Domain.Decision(CancelLate, {
  reads: { klass: Klass, seat: Seat },
  keyOf: (cmd) => ({ klass: cmd.classId, seat: pairKey(cmd.classId, cmd.by) }),
  decide: ({ klass, seat }, cmd) => {
    const s = klass.state;
    if (s._tag !== "Open") return new NoSuchClass();
    if (seat.state._tag !== "Held" || seat.state.classId !== cmd.classId || seat.state.by !== cmd.by || s.taken <= 0) return new NotBooked();
    if (cmd.at < s.startsAt - 24 * HOUR) return new NotLateYet();
    if (cmd.at >= s.startsAt) return new BookingClosed();
    return [klass.record(new SeatFreed({ by: cmd.by })), seat.record(new SeatLet({ classId: cmd.classId, by: cmd.by }))];
  },
}) {}

export class Waiting extends Domain.Decision(Wait, {
  reads: { klass: Klass, spot: WaitSpot, seat: Seat },
  keyOf: (cmd) => ({ klass: cmd.classId, spot: pairKey(cmd.classId, cmd.who), seat: pairKey(cmd.classId, cmd.who) }),
  decide: ({ klass, spot, seat }, cmd) => {
    const s = klass.state;
    if (s._tag !== "Open") return new NoSuchClass();
    if (s.taken < s.seats) return new SeatsLeft();
    if (seat.state._tag === "Held") return new AlreadyBooked();
    if (spot.state._tag === "In") return new AlreadyWaiting();
    return [spot.record(new WaitJoined({ classId: cmd.classId, who: cmd.who }))];
  },
}) {}

export class Promoting extends Domain.Decision(SeatFromWaitlist, {
  reads: { klass: Klass, spot: WaitSpot, seat: Seat },
  keyOf: (cmd) => ({ klass: cmd.classId, spot: pairKey(cmd.classId, cmd.who), seat: pairKey(cmd.classId, cmd.who) }),
  decide: ({ klass, spot, seat }, cmd) => {
    const s = klass.state;
    if (s._tag !== "Open") return new NoSuchClass();
    if (spot.state._tag !== "In" || spot.state.classId !== cmd.classId || spot.state.who !== cmd.who || seat.state._tag === "Held") return new NobodyWaiting();
    if (s.taken >= s.seats) return new ClassFull();
    return [klass.record(new SeatTaken({ by: cmd.who })), seat.record(new SeatHeld({ classId: cmd.classId, by: cmd.who })), spot.record(new WaitLeft({ classId: cmd.classId, who: cmd.who }))];
  },
}) {}

const ClassRow = Schema.Struct({ classId: Schema.String, name: Schema.String, startsAt: Schema.Int, seats: Schema.Int, taken: Schema.Int, closed: Schema.Boolean });
export class Classes extends Domain.View("Classes", {
  from: [Klass],
  key: Schema.Literal("all"),
  keyOf: { Klass: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(ClassRow) }),
  initial: { items: [] },
  evolve: {
    ClassAdded: (v, e, ctx) => ({ items: [...v.items.filter((i) => i.classId !== ctx.source.id), { classId: ctx.source.id, name: e.name, startsAt: e.startsAt, seats: e.seats, taken: 0, closed: false }] }),
    ClassClosed: (v, _e, ctx) => ({ items: v.items.map((i) => (i.classId === ctx.source.id ? { ...i, closed: true } : i)) }),
    SeatTaken: (v, _e, ctx) => ({ items: v.items.map((i) => (i.classId === ctx.source.id ? { ...i, taken: i.taken + 1 } : i)) }),
    SeatFreed: (v, _e, ctx) => ({ items: v.items.map((i) => (i.classId === ctx.source.id ? { ...i, taken: Math.max(0, i.taken - 1) } : i)) }),
  },
}) {}
const BookingRow = Schema.Struct({ classId: Schema.String, by: Schema.String });
export class Bookings extends Domain.View("Bookings", {
  from: [Seat],
  key: Schema.Literal("all"),
  keyOf: { Seat: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(BookingRow) }),
  initial: { items: [] },
  evolve: {
    SeatHeld: (v, e) => ({ items: [...v.items, { classId: e.classId, by: e.by }] }),
    SeatLet: (v, e) => ({ items: v.items.filter((i) => !(i.classId === e.classId && i.by === e.by)) }),
  },
}) {}
const WaitRow = Schema.Struct({ classId: Schema.String, who: Schema.String });
export class Waitlist extends Domain.View("Waitlist", {
  from: [WaitSpot],
  key: Schema.Literal("all"),
  keyOf: { WaitSpot: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(WaitRow) }),
  initial: { items: [] },
  evolve: {
    WaitJoined: (v, e) => ({ items: [...v.items, { classId: e.classId, who: e.who }] }),
    WaitLeft: (v, e) => ({ items: v.items.filter((i) => !(i.classId === e.classId && i.who === e.who)) }),
  },
}) {}
const MemberRow = Schema.Struct({ by: Schema.String, credits: Schema.Int });
export class Members extends Domain.View("Members", {
  from: [Member],
  key: Schema.Literal("all"),
  keyOf: { Member: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(MemberRow) }),
  initial: { items: [] },
  evolve: {
    Joined: (v, e, ctx) => ({ items: [...v.items.filter((i) => i.by !== ctx.source.id), { by: ctx.source.id, credits: e.credits }] }),
    Ended: (v, _e, ctx) => ({ items: v.items.filter((i) => i.by !== ctx.source.id) }),
    CreditsAdded: (v, e, ctx) => ({ items: v.items.map((i) => (i.by === ctx.source.id ? { ...i, credits: i.credits + e.credits } : i)) }),
    CreditUsed: (v, _e, ctx) => ({ items: v.items.map((i) => (i.by === ctx.source.id ? { ...i, credits: i.credits - 1 } : i)) }),
  },
}) {}

export class App extends Domain.Model("App", {
  aggregates: [Klass, Seat, WaitSpot, Member],
  decisions: [Booking, CreditBooking, Cancelling, LateCancelling, Waiting, Promoting],
  views: [Classes, Bookings, Waitlist, Members],
  sometimes: { AClassCanFill: (app) => app.Klass.some((c) => c.state._tag === "Open" && c.state.taken === c.state.seats) },
}) {}
