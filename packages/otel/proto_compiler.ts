import fs from "node:fs";
import * as path from "node:path";
import { Root } from "protobufjs";
import { pbjs, pbts } from "protobufjs-cli";

function main() {
  const root = new Root();
  root.resolvePath = (_origin: string, target: string) => {
    return path.resolve("./generated/", target);
  };

  root.loadSync("opentelemetry/proto/trace/v1/trace.proto");
  root.loadSync("opentelemetry/proto/metrics/v1/metrics.proto");
  root.loadSync("opentelemetry/proto/logs/v1/logs.proto");
  root.loadSync("opentelemetry/proto/resource/v1/resource.proto");
  root.loadSync("opentelemetry/proto/common/v1/common.proto");
  root.loadSync("opentelemetry/proto/collector/trace/v1/trace_service.proto");
  root.loadSync("opentelemetry/proto/collector/logs/v1/logs_service.proto");
  root.loadSync("opentelemetry/proto/collector/metrics/v1/metrics_service.proto");

  const json = root.toJSON();

  fs.writeFile("./generated/bundled.json", JSON.stringify(json), (err) => {
    if (err) {
      console.log(err);
    } else {
      console.log("Converting to JS");
      pbjs.main(["-t", "static-module", "-w", "commonjs", "-o", "./generated/compiled.js", "./generated/bundled.json"]);
      console.log("Generating .d.ts");
      pbts.main(["-o", "./generated/compiled.d.ts", "./generated/compiled.js"]);
      console.log("All done");
    }
  });
}

main();
