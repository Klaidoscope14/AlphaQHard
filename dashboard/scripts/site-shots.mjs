// Takes the dashboard pictures shown on the public pages and in README.md. Run it after the look
// of the dashboard changes, with sample data served by a production build:
//   npm run build && AQ_MOCK=1 AUTH_DISABLED=1 npm start
// Needs Google Chrome (set CHROME to its path if it is elsewhere).
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";

const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const site = process.env.SITE ?? "http://127.0.0.1:3000";
const out = path.join(import.meta.dirname, "../src/components/site/shots");
const docs = path.join(import.meta.dirname, "../../docs/images");
const dir = await mkdtemp(path.join(tmpdir(), "shots-"));
try {
  const shoot = async (page) => {
    const png = path.join(dir, "shot.png");
    await promisify(execFile)(chrome, [
      "--headless=new", `--user-data-dir=${dir}/profile`, "--hide-scrollbars", "--window-size=1200,750",
      "--force-device-scale-factor=2", "--virtual-time-budget=9000", `--screenshot=${png}`, `${site}/${page}`,
    ], { timeout: 45_000 });
    return png;
  };
  const save = async (page, to = out, name = page) => {
    await sharp(await shoot(page)).webp({ quality: 82 }).toFile(path.join(to, `${name}.webp`));
    console.log(`${name}.webp`);
  };
  await shoot("overview"); // starts the sample data and the server
  await save("control"); // as an admin: the pop-up asking to continue or stop
  const { decisions } = await (await fetch(`${site}/api/control/decisions`)).json();
  const { decision_id } = decisions.find((d) => d.status === "waiting");
  await fetch(`${site}/api/control/resolve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision_id, action: "continue" }),
  });
  await save("overview"); // answered, so nothing covers the page
  await save("optimise");
  await save("alerts", docs);
  await save("", docs, "home");
} finally {
  await rm(dir, { recursive: true, force: true });
}
