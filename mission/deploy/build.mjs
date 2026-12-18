import {
  copyFileSync,
  lstatSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scratch = join(root, "mission/.test");
mkdirSync(scratch, { recursive: true });
const build = mkdtempSync(join(scratch, "aws-"));
const release = join(build, "release"),
  site = join(build, "frontend");
console.log("workspace", build);
function copy(from, to) {
  const stat = lstatSync(from);
  if (stat.isDirectory()) {
    for (const name of readdirSync(from))
      copy(join(from, name), join(to, name));
  } else if (stat.isFile()) {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  } else throw Error("Unexpected file " + from);
}
// The SSR card rendering endpoint belongs only to the PC application.
for (const f of [
  "app/layout.tsx",
  "app/globals.css",
  "app/providers.tsx",
  "app/page.tsx",
  "app/checkout",
  "hooks",
  "lib",
  "components",
  "tsconfig.json",
  "package.json",
  "next.config.ts",
])
  copy(join(root, "frontend", f), join(site, f));
copy(
  join(root, "shared/brandconnect-card.ts"),
  join(build, "shared/brandconnect-card.ts"),
);
if (existsSync(join(root, "frontend/node_modules")))
  symlinkSync(
    join(root, "frontend/node_modules"),
    join(site, "node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
const css = join(site, "app/globals.css");
writeFileSync(
  css,
  readFileSync(css, "utf8").replace(
    '@import "tailwindcss";',
    '@import "tailwindcss";\n@source "../app";\n@source "../components";',
  ),
);
execFileSync(
  process.execPath,
  [join(root, "node_modules/next/dist/bin/next"), "build"],
  {
    cwd: site,
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_PUBLIC_WORKSPACE: "mentor",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
copy(join(site, "out"), join(release, "web"));
copy(join(root, "shared/pc-path.mjs"), join(release, "shared/pc-path.mjs"));
for (const f of [
  "server.mjs",
  "pc-relay.mjs",
  "auth-social.mjs",
  "workspace.mjs",
  "workspace-store.mjs",
  "workspace-cards.mjs",
  "feedback.mjs",
  "vertex.mjs",
  "payments.mjs",
  "package.json",
  "package-lock.json",
])
  copy(join(root, "mission", f), join(release, "mission", f));
for (const f of [
  "src/jobs.ts",
  "src/kakao/commands.ts",
  "src/kakao/protocol-media.ts",
  "src/brandconnect/domain.ts",
])
  copy(join(root, "backend", f), join(release, "backend", f));
writeFileSync(
  join(release, "backend/package.json"),
  JSON.stringify({ private: true, type: "module" }),
);
for (const file of readdirSync(release, { recursive: true })) {
  if (
    /(^|[\\/])(\.env|\.data|\.ttj-kakao|node_modules)|\.(db|sqlite|pem|ps1|map)$/i.test(
      file,
    )
  )
    throw Error(file);
  if (
    /\.(js|html|mjs)$/.test(file) &&
    /(?:test|live)_(?:g?sk)_[a-zA-Z0-9]+|GOCSPX-|-----BEGIN PRIVATE KEY-----|127\.0\.0\.1:3001/.test(
      readFileSync(join(release, file), "utf8"),
    )
  )
    throw Error("Check bundle: " + file);
}
for (const f of ["index.html", "checkout.html"])
  if (!existsSync(join(release, "web", f))) throw Error("Missing " + f);
execFileSync("tar", [
  "-czf",
  join(build, "app.tgz"),
  "-C",
  release,
  "mission",
  "backend",
  "web",
  "shared",
]);
console.log("Bundle", join(build, "app.tgz"));
