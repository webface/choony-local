// Fixed by Proofbox: every command and view the model has is served.
import * as Domain from "@alchemy.run/domain";
import { App } from "../src/App.model.ts";

export class AppApi extends Domain.Api("AppApi", { model: App }, { description: "The app's commands and views." }) {}
