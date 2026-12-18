import { run } from "./engine";
const [verb = "help", ...args] = process.argv.slice(2);
try {
  let input = "";
  if (args.includes("--stdin"))
    for await (const chunk of process.stdin) input += chunk.toString();
  const result = await run(verb, args, input);
  console.log(
    typeof result === "string"
      ? result
      : JSON.stringify(result, null, args.includes("--json") ? undefined : 2),
  );
} catch (e) {
  console.error(
    `ttj-kakao-node: ${e instanceof Error ? e.message : "실행 오류"}`,
  );
  process.exitCode = 1;
}
