import { it } from "@effect/vitest";
import { Story } from "@alchemy.run/domain/Story";
import {
  App, BookSeat, CancelSeat, ClassFullRejection, ClassScheduled, ClassSession, MemberSeated,
  MemberReleased, MemberSeats, Seat, SeatHeld, SeatLet, SeatTaken, SeatFreed, ScheduleClass, UploadPhoto,
  PhotoUploaded, AlreadyBooked, BookingClosedAfterStart, LateCancellationRefused, TooManySeats,
  UploadByNonMemberRejected, pairKey,
} from "../src/App.model.ts";

const story = Story.make(App, {});

// Monday 18:00 and 20:00 UTC, Sunday noon, Monday 18:05, Saturday 10:00 (epoch ms)
const MON_6PM = 1767636000000;
const MON_8PM = 1767643200000;
const SUN_NOON = 1767528000000;
const MON_605PM = 1767636300000;
const SAT_10AM = 1767607200000;

const wheel = ClassSession.ref("monday-6pm-wheel");
const mia = MemberSeats.ref("mia");
const cover = "wheel-room.jpg";
// A member's seat in a class is its own record, keyed by the pair.
const seat = (classId: string, by: string) => Seat.ref(pairKey(classId, by));

const scheduled = (id: string, startsAt: number, endsAt: number) =>
  new ClassScheduled({ name: id, startsAt, endsAt, cover });

it.effect("[d1] a full class refuses another seat", () =>
  story(
    Story.given(
      wheel,
      scheduled("Monday 6pm wheel", MON_6PM, MON_8PM),
      ...["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"].map((by) => new SeatTaken({ by })),
    ),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON })),
    Story.rejected(new ClassFullRejection()),
  ),
);

it.effect("[d1] a class is scheduled, then a member books a seat in it", () =>
  story(
    Story.when(new ScheduleClass({ classId: wheel.id, name: "Monday 6pm wheel", startsAt: MON_6PM, endsAt: MON_8PM, cover })),
    Story.then(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM)),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON })),
    Story.then(wheel, new SeatTaken({ by: "mia" })),
    Story.then(seat(wheel.id, "mia"), new SeatHeld({ classId: wheel.id, by: "mia" })),
    Story.then(mia, new MemberSeated({ classId: wheel.id })),
  ),
);

it.effect("[d2] a member who already holds a seat is refused a second one", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.given(seat(wheel.id, "mia"), new SeatHeld({ classId: wheel.id, by: "mia" })),
    Story.given(mia, new MemberSeated({ classId: wheel.id })),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON })),
    Story.rejected(new AlreadyBooked()),
  ),
);

it.effect("[d3] a cancelled seat is freed at once, before the start", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.given(seat(wheel.id, "mia"), new SeatHeld({ classId: wheel.id, by: "mia" })),
    Story.given(mia, new MemberSeated({ classId: wheel.id })),
    Story.when(new CancelSeat({ classId: wheel.id, by: "mia", at: SUN_NOON })),
    Story.then(wheel, new SeatFreed({ by: "mia" })),
    Story.then(seat(wheel.id, "mia"), new SeatLet({ by: "mia" })),
    Story.then(mia, new MemberReleased({ classId: wheel.id })),
  ),
);

it.effect("[d4] a seat cannot be cancelled once the class has started", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.given(seat(wheel.id, "mia"), new SeatHeld({ classId: wheel.id, by: "mia" })),
    Story.given(mia, new MemberSeated({ classId: wheel.id })),
    Story.when(new CancelSeat({ classId: wheel.id, by: "mia", at: MON_605PM })),
    Story.rejected(new LateCancellationRefused()),
  ),
);

it.effect("[d5] nobody can book a class after it has started", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM)),
    Story.when(new BookSeat({ classId: wheel.id, by: "sam", at: MON_605PM })),
    Story.rejected(new BookingClosedAfterStart()),
  ),
);

it.effect("[d6] a member holds at most three seats at once", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM)),
    Story.given(mia, new MemberSeated({ classId: "a" }), new MemberSeated({ classId: "b" }), new MemberSeated({ classId: "c" })),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON })),
    Story.rejected(new TooManySeats()),
  ),
);

it.effect("[d7] only a member who holds a seat may upload a photo", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.given(seat(wheel.id, "mia"), new SeatHeld({ classId: wheel.id, by: "mia" })),
    Story.when(new UploadPhoto({ classId: wheel.id, by: "sam", file: "piece.jpg" })),
    Story.rejected(new UploadByNonMemberRejected()),
  ),
);

it.effect("[d7] a member who holds a seat uploads a photo of their piece", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.given(seat(wheel.id, "mia"), new SeatHeld({ classId: wheel.id, by: "mia" })),
    Story.when(new UploadPhoto({ classId: wheel.id, by: "mia", file: "piece.jpg" })),
    Story.then(wheel, new PhotoUploaded({ by: "mia", file: "piece.jpg" })),
  ),
);

it.effect("[d10] a member who already holds a seat is not charged or booked again", () =>
  story(
    Story.given(wheel, scheduled("Saturday beginners", SAT_10AM, SAT_10AM + 7200000), new SeatTaken({ by: "maya" })),
    Story.given(seat(wheel.id, "maya"), new SeatHeld({ classId: wheel.id, by: "maya" })),
    Story.when(new BookSeat({ classId: wheel.id, by: "maya", at: SUN_NOON })),
    Story.rejected(new AlreadyBooked()),
  ),
);
