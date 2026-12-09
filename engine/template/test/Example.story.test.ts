import { it } from "@effect/vitest";
import { Story } from "@alchemy.run/domain/Story";
import {
  App, ClassFull, ClassId, ClassScheduled, GroupClass, SeatFreed, SeatTaken,
  ScheduleClass, TakeSeat, FreeSeat, AlreadyIn,
} from "../src/App.model.ts";

const story = Story.make(App, {});
const yoga = GroupClass.ref(ClassId.make("yoga-tue-0900"));

it.effect("[d1] a full class refuses another seat", () =>
  story(
    Story.given(yoga, new ClassScheduled({ seats: 2 }), new SeatTaken({ by: "maya" }), new SeatTaken({ by: "leo" })),
    Story.when(new TakeSeat({ classId: yoga.id, by: "ana" })),
    Story.rejected(new ClassFull()),
  ),
);

it.effect("[d2] nobody holds two seats, and a freed seat can be taken again", () =>
  story(
    Story.when(new ScheduleClass({ classId: yoga.id, seats: 1 })),
    Story.then(yoga, new ClassScheduled({ seats: 1 })),
    Story.when(new TakeSeat({ classId: yoga.id, by: "maya" })),
    Story.then(yoga, new SeatTaken({ by: "maya" })),
    Story.when(new TakeSeat({ classId: yoga.id, by: "maya" })),
    Story.rejected(new AlreadyIn()),
    Story.when(new FreeSeat({ classId: yoga.id, by: "maya" })),
    Story.then(yoga, new SeatFreed({ by: "maya" })),
    Story.when(new TakeSeat({ classId: yoga.id, by: "leo" })),
    Story.then(yoga, new SeatTaken({ by: "leo" })),
  ),
);
