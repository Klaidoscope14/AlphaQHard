// Runs the dashboard with sample data, no backend needed: npm run dev:mock
import { spawn } from "node:child_process";

const child = spawn("npx", ["next", "dev", ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, AQ_MOCK: "1" },
});
child.on("exit", (code) => process.exit(code ?? 0));
