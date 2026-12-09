import { it } from "@effect/vitest";
import { Story } from "@alchemy.run/domain/Story";
import {
  App, BookSeat, CancelSeat, ClassFullRejection, ClassScheduled, ClassSession, MemberSeated,
  MemberReleased, MemberSeats, SeatTaken, SeatFreed, ScheduleClass, UploadPhoto, PhotoUploaded,
  AlreadyBooked, BookingClosedAfterStart, LateCancellationRefused, OverlappingBookingRejected,
  UploadByNonMemberRejected,
} from "../src/App.model.ts";

const story = Story.make(App, {});

// Monday 18:00 and 20:00 UTC, Monday 19:00 to 21:00, Sunday noon (epoch ms)
const MON_6PM = 1767636000000;
const MON_8PM = 1767643200000;
const MON_7PM = 1767639600000;
const MON_9PM = 1767646800000;
const SUN_NOON = 1767528000000;
const MON_605PM = 1767636300000;
const SUN_NOON_AT = 1767528000000;
const SAT_10AM = 1767607200000;

const wheel = ClassSession.ref("monday-6pm-wheel");
const wheelA = ClassSession.ref("monday-6pm-a");
const wheelB = ClassSession.ref("monday-7pm-b");
const mia = MemberSeats.ref("mia");
const cover = "wheel-room.jpg";

const scheduled = (id: string, startsAt: number, endsAt: number) =>
  new ClassScheduled({ name: id, startsAt, endsAt, cover });

it.effect("[d1] a full class refuses another seat", () =>
  story(
    Story.given(
      wheel,
      scheduled("Monday 6pm wheel", MON_6PM, MON_8PM),
      new SeatTaken({ by: "m1" }),
      new SeatTaken({ by: "m2" }),
      new SeatTaken({ by: "m3" }),
      new SeatTaken({ by: "m4" }),
      new SeatTaken({ by: "m5" }),
      new SeatTaken({ by: "m6" }),
      new SeatTaken({ by: "m7" }),
      new SeatTaken({ by: "m8" }),
    ),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON_AT })),
    Story.rejected(new ClassFullRejection()),
  ),
);

it.effect("[d1] a class is scheduled, then a member books a seat in it", () =>
  story(
    Story.when(new ScheduleClass({ classId: wheel.id, name: "Monday 6pm wheel", startsAt: MON_6PM, endsAt: MON_8PM, cover })),
    Story.then(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM)),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON_AT })),
    Story.then(wheel, new SeatTaken({ by: "mia" })),
    Story.then(mia, new MemberSeated({ classId: wheel.id, startsAt: MON_6PM, endsAt: MON_8PM })),
  ),
);

it.effect("[d2] a member who already holds a seat is refused a second one", () =>
  story(
    Story.given(
      wheel,
      scheduled("Monday 6pm wheel", MON_6PM, MON_8PM),
      new SeatTaken({ by: "mia" }),
    ),
    Story.given(mia, new MemberSeated({ classId: wheel.id, startsAt: MON_6PM, endsAt: MON_8PM })),
    Story.when(new BookSeat({ classId: wheel.id, by: "mia", at: SUN_NOON_AT })),
    Story.rejected(new AlreadyBooked()),
  ),
);

it.effect("[d3] a cancelled seat is freed at once, before the start", () =>
  story(
    Story.given(
      wheel,
      scheduled("Monday 6pm wheel", MON_6PM, MON_8PM),
      new SeatTaken({ by: "mia" }),
    ),
    Story.given(mia, new MemberSeated({ classId: wheel.id, startsAt: MON_6PM, endsAt: MON_8PM })),
    Story.when(new CancelSeat({ classId: wheel.id, by: "mia", at: SUN_NOON })),
    Story.then(wheel, new SeatFreed({ by: "mia" })),
    Story.then(mia, new MemberReleased({ classId: wheel.id })),
  ),
);

it.effect("[d4] a seat cannot be cancelled once the class has started", () =>
  story(
    Story.given(
      wheel,
      scheduled("Monday 6pm wheel", MON_6PM, MON_8PM),
      new SeatTaken({ by: "mia" }),
    ),
    Story.given(mia, new MemberSeated({ classId: wheel.id, startsAt: MON_6PM, endsAt: MON_8PM })),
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

it.effect("[d6] a member cannot hold seats in two overlapping classes", () =>
  story(
    Story.given(
      wheelA,
      scheduled("Monday 6pm A", MON_6PM, MON_8PM),
      new SeatTaken({ by: "mia" }),
    ),
    Story.given(wheelB, scheduled("Monday 7pm B", MON_7PM, MON_9PM)),
    Story.given(mia, new MemberSeated({ classId: wheelA.id, startsAt: MON_6PM, endsAt: MON_8PM })),
    Story.when(new BookSeat({ classId: wheelB.id, by: "mia", at: SUN_NOON_AT })),
    Story.rejected(new OverlappingBookingRejected()),
  ),
);

it.effect("[d7] only a member who held a seat may upload a photo", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.when(new UploadPhoto({ classId: wheel.id, by: "sam", file: "piece.jpg" })),
    Story.rejected(new UploadByNonMemberRejected()),
  ),
);

it.effect("[d7] a member who held a seat uploads a photo of their piece", () =>
  story(
    Story.given(wheel, scheduled("Monday 6pm wheel", MON_6PM, MON_8PM), new SeatTaken({ by: "mia" })),
    Story.when(new UploadPhoto({ classId: wheel.id, by: "mia", file: "piece.jpg" })),
    Story.then(wheel, new PhotoUploaded({ by: "mia", file: "piece.jpg" })),
  ),
);

it.effect("[d10] a member who already holds a seat is not charged or booked again", () =>
  story(
    Story.given(
      wheel,
      scheduled("Saturday beginners", SAT_10AM, SAT_10AM + 7200000),
      new SeatTaken({ by: "maya" }),
    ),
    Story.given(mia, new MemberSeated({ classId: wheel.id, startsAt: SAT_10AM, endsAt: SAT_10AM + 7200000 })),
    Story.when(new BookSeat({ classId: wheel.id, by: "maya", at: SUN_NOON_AT })),
    Story.rejected(new AlreadyBooked()),
  ),
);
