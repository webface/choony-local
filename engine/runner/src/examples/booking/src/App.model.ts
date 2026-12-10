import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

// One seat per member per class: the seat's key is the pair. Never join text in keyOf.
export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b]);
}

// ---------- Rejections ----------
export class ClassFullRejection extends Domain.Rejection("ClassFullRejection") {}
export class BookingClosedAfterStart extends Domain.Rejection("BookingClosedAfterStart") {}
export class LateCancellationRefused extends Domain.Rejection("LateCancellationRefused") {}
export class UploadByNonMemberRejected extends Domain.Rejection("UploadByNonMemberRejected") {}
export class AlreadyBooked extends Domain.Rejection("AlreadyBooked") {}
export class ClassNotScheduled extends Domain.Rejection("ClassNotScheduled") {}
export class AlreadyScheduled extends Domain.Rejection("AlreadyScheduled") {}
export class InvalidTime extends Domain.Rejection("InvalidTime") {}
export class TooManySeats extends Domain.Rejection("TooManySeats") {}
export class NotBooked extends Domain.Rejection("NotBooked") {}

// ---------- Class events and commands ----------
export class ClassScheduled extends Domain.Event("ClassScheduled", {
  name: Schema.String,
  startsAt: Schema.Int,
  endsAt: Schema.Int,
  cover: Schema.String,
}) {}
export class SeatTaken extends Domain.Event("SeatTaken", { by: Schema.String }) {}
export class SeatFreed extends Domain.Event("SeatFreed", { by: Schema.String }) {}
export class SeatHeld extends Domain.Event("SeatHeld", { classId: Schema.String, by: Schema.String }) {}
export class SeatLet extends Domain.Event("SeatLet", { by: Schema.String }) {}
export class PhotoUploaded extends Domain.Event("PhotoUploaded", {
  by: Schema.String,
  file: Schema.String,
}) {}

export class ScheduleClass extends Domain.Command("ScheduleClass", {
  input: {
    classId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
    startsAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    endsAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    cover: Schema.String.check(Schema.isMaxLength(500)),
  },
  events: [ClassScheduled],
  rejects: [AlreadyScheduled, InvalidTime],
}) {}

export class UploadPhoto extends Domain.Command("UploadPhoto", {
  input: {
    classId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    by: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    file: Schema.String.check(Schema.isMaxLength(500)),
  },
  events: [PhotoUploaded],
  rejects: [ClassNotScheduled, UploadByNonMemberRejected],
}) {}

// ---------- Member events ----------
export class MemberSeated extends Domain.Event("MemberSeated", { classId: Schema.String }) {}
export class MemberReleased extends Domain.Event("MemberReleased", { classId: Schema.String }) {}

// ---------- Booking commands (decisions) ----------
// `at` is the time the member acts, in epoch milliseconds, so the cutoff is judged on what was sent.
export class BookSeat extends Domain.Command("BookSeat", {
  input: {
    classId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    by: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    at: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  events: [SeatTaken, SeatHeld, MemberSeated],
  rejects: [
    ClassNotScheduled,
    BookingClosedAfterStart,
    AlreadyBooked,
    ClassFullRejection,
    TooManySeats,
  ],
}) {}

export class CancelSeat extends Domain.Command("CancelSeat", {
  input: {
    classId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    by: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    at: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  events: [SeatFreed, SeatLet, MemberReleased],
  rejects: [ClassNotScheduled, LateCancellationRefused, NotBooked],
}) {}

// ---------- Aggregates ----------
// The class holds a count of seats taken, not a list of people: its rules are then proved for every case.
const SEATS = 8;

const ClassState = Schema.Union([
  Schema.TaggedStruct("Draft", {}),
  Schema.TaggedStruct("Open", {
    name: Schema.String,
    startsAt: Schema.Int,
    endsAt: Schema.Int,
    cover: Schema.String,
    taken: Schema.Int,
  }),
]);

export class ClassSession extends Domain.Aggregate("ClassSession", {
  id: Schema.String,
  state: ClassState,
  initial: { _tag: "Draft" },
  commands: [ScheduleClass],
  events: [SeatTaken, SeatFreed, PhotoUploaded],
  keyOf: (cmd) => cmd.classId,
  invariants: {
    NeverOverbooked: (s) => s._tag !== "Open" || (s.taken >= 0 && s.taken <= SEATS),
  },
  decide: {
    ScheduleClass: (s, cmd) =>
      s._tag === "Open"
        ? new AlreadyScheduled()
        : cmd.endsAt <= cmd.startsAt
          ? new InvalidTime()
          : [
              new ClassScheduled({
                name: cmd.name,
                startsAt: cmd.startsAt,
                endsAt: cmd.endsAt,
                cover: cmd.cover,
              }),
            ],
  },
  evolve: {
    ClassScheduled: (_, e) => ({
      _tag: "Open" as const,
      name: e.name,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      cover: e.cover,
      taken: 0,
    }),
    SeatTaken: (s) => (s._tag === "Open" ? { ...s, taken: s.taken + 1 } : s),
    SeatFreed: (s) => (s._tag === "Open" ? { ...s, taken: s.taken - 1 } : s),
    PhotoUploaded: (s) => s,
  },
}) {}

// One record per member per class: "nobody books twice" is its key.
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

// A member's seats across classes, as a count: "at most 3 seats at once" is a rule on it.
const MAX_SEATS = 3;
export class MemberSeats extends Domain.Aggregate("MemberSeats", {
  id: Schema.String,
  state: Schema.Struct({ held: Schema.Int }),
  initial: { held: 0 },
  events: [MemberSeated, MemberReleased],
  invariants: {
    AtMostThreeSeats: (s) => s.held >= 0 && s.held <= MAX_SEATS,
  },
  evolve: {
    MemberSeated: (s) => ({ held: s.held + 1 }),
    MemberReleased: (s) => ({ held: s.held - 1 }),
  },
}) {}

// ---------- Booking decisions ----------
export class Booking extends Domain.Decision(BookSeat, {
  reads: { classSession: ClassSession, seat: Seat, member: MemberSeats },
  keyOf: (cmd) => ({ classSession: cmd.classId, seat: pairKey(cmd.classId, cmd.by), member: cmd.by }),
  decide: ({ classSession, seat, member }, cmd) => {
    const s = classSession.state;
    const now = cmd.at;
    if (s._tag !== "Open") return new ClassNotScheduled();
    if (now >= s.startsAt) return new BookingClosedAfterStart();
    if (seat.state._tag === "Held") return new AlreadyBooked();
    if (s.taken >= SEATS) return new ClassFullRejection();
    if (member.state.held >= MAX_SEATS) return new TooManySeats();
    return [
      classSession.record(new SeatTaken({ by: cmd.by })),
      seat.record(new SeatHeld({ classId: cmd.classId, by: cmd.by })),
      member.record(new MemberSeated({ classId: cmd.classId })),
    ];
  },
  transitions: {
    ABookingTakesExactlyOneSeat: ({ before, after, events }) =>
      events.length === 0 || before.classSession._tag !== "Open" || after.classSession._tag !== "Open" ||
      after.classSession.taken === before.classSession.taken + 1,
  },
}) {}

export class Releasing extends Domain.Decision(CancelSeat, {
  reads: { classSession: ClassSession, seat: Seat, member: MemberSeats },
  keyOf: (cmd) => ({ classSession: cmd.classId, seat: pairKey(cmd.classId, cmd.by), member: cmd.by }),
  decide: ({ classSession, seat, member }, cmd) => {
    const s = classSession.state;
    const now = cmd.at;
    if (s._tag !== "Open") return new ClassNotScheduled();
    if (now >= s.startsAt) return new LateCancellationRefused();
    // Check the stored parts, not only the key, and never let the count go below zero.
    if (seat.state._tag !== "Held" || seat.state.classId !== cmd.classId || seat.state.by !== cmd.by || s.taken <= 0 || member.state.held <= 0)
      return new NotBooked();
    return [
      classSession.record(new SeatFreed({ by: cmd.by })),
      seat.record(new SeatLet({ by: cmd.by })),
      member.record(new MemberReleased({ classId: cmd.classId })),
    ];
  },
}) {}

// Only someone holding a seat in the class may add its photos: the seat says so.
export class Uploading extends Domain.Decision(UploadPhoto, {
  reads: { classSession: ClassSession, seat: Seat },
  keyOf: (cmd) => ({ classSession: cmd.classId, seat: pairKey(cmd.classId, cmd.by) }),
  decide: ({ classSession, seat }, cmd) =>
    classSession.state._tag !== "Open"
      ? new ClassNotScheduled()
      : seat.state._tag !== "Held" || seat.state.classId !== cmd.classId || seat.state.by !== cmd.by
        ? new UploadByNonMemberRejected()
        : [classSession.record(new PhotoUploaded({ by: cmd.by, file: cmd.file }))],
}) {}

// ---------- Directory views ----------
const ClassRow = Schema.Struct({
  classId: Schema.String,
  name: Schema.String,
  startsAt: Schema.Int,
  endsAt: Schema.Int,
  cover: Schema.String,
  taken: Schema.Int,
  seats: Schema.Int,
});

export class Classes extends Domain.View("Classes", {
  from: [ClassSession],
  key: Schema.Literal("all"),
  keyOf: { ClassSession: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(ClassRow).check(Schema.isMaxLength(200)) }),
  initial: { items: [] },
  evolve: {
    ClassScheduled: (v, e, ctx) => ({
      items: [
        ...v.items.filter((i) => i.classId !== ctx.source.id),
        {
          classId: ctx.source.id,
          name: e.name,
          startsAt: e.startsAt,
          endsAt: e.endsAt,
          cover: e.cover,
          taken: 0,
          seats: 8,
        },
      ],
    }),
    SeatTaken: (v, _e, ctx) => ({
      items: v.items.map((i) => (i.classId === ctx.source.id ? { ...i, taken: i.taken + 1 } : i)),
    }),
    SeatFreed: (v, _e, ctx) => ({
      items: v.items.map((i) =>
        i.classId === ctx.source.id ? { ...i, taken: Math.max(0, i.taken - 1) } : i,
      ),
    }),
    PhotoUploaded: (v) => v,
  },
}) {}

const PhotoEntry = Schema.Struct({ classId: Schema.String, by: Schema.String, file: Schema.String });

export class Photos extends Domain.View("Photos", {
  from: [ClassSession],
  key: Schema.Literal("all"),
  keyOf: { ClassSession: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(PhotoEntry).check(Schema.isMaxLength(500)) }),
  initial: { items: [] },
  evolve: {
    ClassScheduled: (v) => v,
    SeatTaken: (v) => v,
    SeatFreed: (v) => v,
    PhotoUploaded: (v, e, ctx) => ({
      items: [...v.items, { classId: ctx.source.id, by: e.by, file: e.file }],
    }),
  },
}) {}

export class App extends Domain.Model("App", {
  aggregates: [ClassSession, Seat, MemberSeats],
  decisions: [Booking, Releasing, Uploading],
  views: [Classes, Photos],
  sometimes: {
    AMemberCanBook: (app) =>
      app.ClassSession.some((c) => c.state._tag === "Open" && c.state.taken >= 1),
  },
}) {}
