import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

// ---------- Rejections ----------
export class ClassFullRejection extends Domain.Rejection("ClassFullRejection") {}
export class BookingClosedAfterStart extends Domain.Rejection("BookingClosedAfterStart") {}
export class LateCancellationRefused extends Domain.Rejection("LateCancellationRefused") {}
export class OverlappingBookingRejected extends Domain.Rejection("OverlappingBookingRejected") {}
export class UploadByNonMemberRejected extends Domain.Rejection("UploadByNonMemberRejected") {}
export class AlreadyBooked extends Domain.Rejection("AlreadyBooked") {}
export class ClassNotScheduled extends Domain.Rejection("ClassNotScheduled") {}
export class AlreadyScheduled extends Domain.Rejection("AlreadyScheduled") {}
export class InvalidTime extends Domain.Rejection("InvalidTime") {}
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
export class MemberSeated extends Domain.Event("MemberSeated", {
  classId: Schema.String,
  startsAt: Schema.Int,
  endsAt: Schema.Int,
}) {}
export class MemberReleased extends Domain.Event("MemberReleased", { classId: Schema.String }) {}

// ---------- Booking commands (decisions) ----------
// `at` is the time the member acts, in epoch milliseconds, so the cutoff is judged on what was sent.
export class BookSeat extends Domain.Command("BookSeat", {
  input: {
    classId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    by: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    at: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  events: [SeatTaken, MemberSeated],
  rejects: [
    ClassNotScheduled,
    BookingClosedAfterStart,
    AlreadyBooked,
    ClassFullRejection,
    OverlappingBookingRejected,
  ],
}) {}

export class CancelSeat extends Domain.Command("CancelSeat", {
  input: {
    classId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    by: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    at: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  events: [SeatFreed, MemberReleased],
  rejects: [ClassNotScheduled, LateCancellationRefused, NotBooked],
}) {}

// ---------- Aggregates ----------
const Holders = Schema.Array(Schema.String).check(Schema.isMaxLength(8));

const ClassState = Schema.Union([
  Schema.TaggedStruct("Draft", {}),
  Schema.TaggedStruct("Open", {
    name: Schema.String,
    startsAt: Schema.Int,
    endsAt: Schema.Int,
    cover: Schema.String,
    holders: Holders,
  }),
]);

export class ClassSession extends Domain.Aggregate("ClassSession", {
  id: Schema.String,
  state: ClassState,
  initial: { _tag: "Draft" },
  commands: [ScheduleClass, UploadPhoto],
  events: [SeatTaken, SeatFreed, PhotoUploaded],
  keyOf: (cmd) => cmd.classId,
  invariants: {
    NeverOverbooked: (s) => s._tag !== "Open" || s.holders.length <= 8,
    NobodyTwice: (s) => s._tag !== "Open" || new Set(s.holders).size === s.holders.length,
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
    UploadPhoto: (s, cmd) =>
      s._tag !== "Open"
        ? new ClassNotScheduled()
        : !s.holders.includes(cmd.by)
          ? new UploadByNonMemberRejected()
          : [new PhotoUploaded({ by: cmd.by, file: cmd.file })],
  },
  evolve: {
    ClassScheduled: (_, e) => ({
      _tag: "Open" as const,
      name: e.name,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      cover: e.cover,
      holders: [] as ReadonlyArray<string>,
    }),
    SeatTaken: (s, e) => (s._tag === "Open" ? { ...s, holders: [...s.holders, e.by] } : s),
    SeatFreed: (s, e) =>
      s._tag === "Open" ? { ...s, holders: s.holders.filter((h) => h !== e.by) } : s,
    PhotoUploaded: (s) => s,
  },
}) {}

const SeatRow = Schema.Struct({
  classId: Schema.String,
  startsAt: Schema.Int,
  endsAt: Schema.Int,
});
type SeatRowT = typeof SeatRow.Type;

export class MemberSeats extends Domain.Aggregate("MemberSeats", {
  id: Schema.String,
  state: Schema.Struct({ seats: Schema.Array(SeatRow).check(Schema.isMaxLength(10)) }),
  initial: { seats: [] },
  events: [MemberSeated, MemberReleased],
  invariants: {
    OneSeatPerClass: (s) =>
      s.seats.every((a: SeatRowT) =>
        s.seats.every((b: SeatRowT) => a === b || a.classId !== b.classId),
      ),
    NoOverlappingSeats: (s) =>
      s.seats.every((a: SeatRowT) =>
        s.seats.every(
          (b: SeatRowT) => a.classId === b.classId || a.endsAt <= b.startsAt || b.endsAt <= a.startsAt,
        ),
      ),
  },
  evolve: {
    MemberSeated: (s, e) => ({
      seats: [...s.seats, { classId: e.classId, startsAt: e.startsAt, endsAt: e.endsAt }],
    }),
    MemberReleased: (s, e) => ({
      seats: s.seats.filter((x: SeatRowT) => x.classId !== e.classId),
    }),
  },
}) {}

// ---------- Booking decisions ----------
export class Booking extends Domain.Decision(BookSeat, {
  reads: { classSession: ClassSession, member: MemberSeats },
  keyOf: (cmd) => ({ classSession: cmd.classId, member: cmd.by }),
  decide: ({ classSession, member }, cmd) => {
    const s = classSession.state;
    const now = cmd.at;
    if (s._tag !== "Open") return new ClassNotScheduled();
    if (now >= s.startsAt) return new BookingClosedAfterStart();
    if (s.holders.includes(cmd.by)) return new AlreadyBooked();
    if (s.holders.length >= 8) return new ClassFullRejection();
    if (member.state.seats.some((x: SeatRowT) => x.startsAt < s.endsAt && s.startsAt < x.endsAt))
      return new OverlappingBookingRejected();
    return [
      classSession.record(new SeatTaken({ by: cmd.by })),
      member.record(new MemberSeated({ classId: cmd.classId, startsAt: s.startsAt, endsAt: s.endsAt })),
    ];
  },
}) {}

export class Releasing extends Domain.Decision(CancelSeat, {
  reads: { classSession: ClassSession, member: MemberSeats },
  keyOf: (cmd) => ({ classSession: cmd.classId, member: cmd.by }),
  decide: ({ classSession, member }, cmd) => {
    const s = classSession.state;
    const now = cmd.at;
    if (s._tag !== "Open") return new ClassNotScheduled();
    if (now >= s.startsAt) return new LateCancellationRefused();
    if (!s.holders.includes(cmd.by)) return new NotBooked();
    return [
      classSession.record(new SeatFreed({ by: cmd.by })),
      member.record(new MemberReleased({ classId: cmd.classId })),
    ];
  },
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
  aggregates: [ClassSession, MemberSeats],
  decisions: [Booking, Releasing],
  views: [Classes, Photos],
  sometimes: {
    AMemberCanBook: (app) =>
      app.ClassSession.some((c) => c.state._tag === "Open" && c.state.holders.length >= 1),
  },
}) {}
