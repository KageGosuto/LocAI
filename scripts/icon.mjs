import { chromium } from "playwright-core";
import fs from "node:fs";
const b = await chromium.launch({ executablePath: process.env.CHROME });
const p = await b.newPage({ viewport: { width: 512, height: 512 } });
await p.setContent(`<style>*{margin:0}</style>${fs.readFileSync("scripts/icon.svg", "utf8")}`);
await p.screenshot({ path: "electron/icon.png", omitBackground: true });
await b.close();
