// Fixed by Proofbox: prints the model's shape as JSON (run: node server/shape-cli.ts).
import { App } from "../src/App.model.ts";
import { shapeOf } from "./shape.ts";
process.stdout.write(JSON.stringify(shapeOf(App)));
