import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

// A test app for reserved seats: shows, and one person per seat per show.
export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b]);
}
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60));
const Time = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export class NoSuchShow extends Domain.Rejection("NoSuchShow") {}
export class AlreadyAdded extends Domain.Rejection("AlreadyAdded") {}
export class SeatGone extends Domain.Rejection("SeatGone") {}
export class NotYours extends Domain.Rejection("NotYours") {}

export class ShowAdded extends Domain.Event("ShowAdded", { name: Schema.String, at: Schema.Int }) {}
export class ChairHeld extends Domain.Event("ChairHeld", { showId: Schema.String, seat: Schema.String, by: Schema.String }) {}
export class ChairLet extends Domain.Event("ChairLet", { showId: Schema.String, seat: Schema.String, by: Schema.String }) {}

export class AddShow extends Domain.Command("AddShow", { input: { showId: Id, name: Id, at: Time }, events: [ShowAdded], rejects: [AlreadyAdded] }) {}
export class BookSeat extends Domain.Command("BookSeat", { input: { showId: Id, seat: Id, by: Id }, events: [ChairHeld], rejects: [NoSuchShow, SeatGone] }) {}
export class GiveBack extends Domain.Command("GiveBack", { input: { showId: Id, seat: Id, by: Id }, events: [ChairLet], rejects: [NoSuchShow, NotYours] }) {}

export class Show extends Domain.Aggregate("Show", {
  id: Schema.String,
  state: Schema.Union([Schema.TaggedStruct("None", {}), Schema.TaggedStruct("On", { name: Schema.String, at: Schema.Int })]),
  initial: { _tag: "None" },
  commands: [AddShow],
  keyOf: (cmd) => cmd.showId,
  decide: { AddShow: (s, cmd) => (s._tag === "On" ? new AlreadyAdded() : [new ShowAdded({ name: cmd.name, at: cmd.at })]) },
  evolve: { ShowAdded: (_, e) => ({ _tag: "On" as const, name: e.name, at: e.at }) },
}) {}

export class Chair extends Domain.Aggregate("Chair", {
  id: Schema.String,
  state: Schema.Union([Schema.TaggedStruct("Free", {}), Schema.TaggedStruct("Held", { by: Schema.String })]),
  initial: { _tag: "Free" },
  events: [ChairHeld, ChairLet],
  invariants: { OnePersonPerSeat: (s) => s._tag === "Free" || s.by.length > 0 },
  evolve: { ChairHeld: (_, e) => ({ _tag: "Held" as const, by: e.by }), ChairLet: () => ({ _tag: "Free" as const }) },
}) {}

export class Seating extends Domain.Decision(BookSeat, {
  reads: { show: Show, chair: Chair },
  keyOf: (cmd) => ({ show: cmd.showId, chair: pairKey(cmd.showId, cmd.seat) }),
  decide: ({ show, chair }, cmd) => {
    if (show.state._tag !== "On") return new NoSuchShow();
    if (chair.state._tag === "Held") return new SeatGone();
    return [chair.record(new ChairHeld({ showId: cmd.showId, seat: cmd.seat, by: cmd.by }))];
  },
}) {}
export class Returning extends Domain.Decision(GiveBack, {
  reads: { show: Show, chair: Chair },
  keyOf: (cmd) => ({ show: cmd.showId, chair: pairKey(cmd.showId, cmd.seat) }),
  decide: ({ show, chair }, cmd) => {
    if (show.state._tag !== "On") return new NoSuchShow();
    if (chair.state._tag !== "Held" || chair.state.by !== cmd.by) return new NotYours();
    return [chair.record(new ChairLet({ showId: cmd.showId, seat: cmd.seat, by: cmd.by }))];
  },
}) {}

const ShowRow = Schema.Struct({ showId: Schema.String, name: Schema.String, at: Schema.Int });
export class Shows extends Domain.View("Shows", {
  from: [Show],
  key: Schema.Literal("all"),
  keyOf: { Show: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(ShowRow) }),
  initial: { items: [] },
  evolve: { ShowAdded: (v, e, ctx) => ({ items: [...v.items, { showId: ctx.source.id, name: e.name, at: e.at }] }) },
}) {}
const SeatRow = Schema.Struct({ showId: Schema.String, seat: Schema.String, by: Schema.String });
export class Seats extends Domain.View("Seats", {
  from: [Chair],
  key: Schema.Literal("all"),
  keyOf: { Chair: () => "all" as const },
  state: Schema.Struct({ items: Schema.Array(SeatRow) }),
  initial: { items: [] },
  evolve: {
    ChairHeld: (v, e) => ({ items: [...v.items, { showId: e.showId, seat: e.seat, by: e.by }] }),
    ChairLet: (v, e) => ({ items: v.items.filter((i) => !(i.showId === e.showId && i.seat === e.seat)) }),
  },
}) {}

export class App extends Domain.Model("App", {
  aggregates: [Show, Chair],
  decisions: [Seating, Returning],
  views: [Shows, Seats],
}) {}
