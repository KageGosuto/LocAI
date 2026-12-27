import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openApp, skip, until } from "./browser-app.mjs";

test("training presets, custom token counts and multi-file selection in Electron", { skip, timeout: 120000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-training-ui-")));
  let live;
  try {
    live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
    const { win, api } = live;
    win.setDefaultTimeout(10000);
    const button = (name) => win.getByRole("button", { name, exact: true });
    await button("Fine-tuning").click();
    await win.click('a[href="#/train"]');
    const field = win.getByLabel(/^Context length/);
    assert.equal(await field.inputValue(), "2048");
    for (const k of [2, 4, 8, 16, 32, 64]) {
      await button(`${k}K`).click();
      await until(async () => (await field.inputValue()) === String(k * 1024), "the selected context length");
      assert.equal(await field.evaluate((e) => e.validity.valid), true);
      assert.equal(await button(`${k}K`).getAttribute("aria-pressed"), "true");
    }
    await win.reload();
    assert.equal(await field.inputValue(), "65536");
    await field.fill("65000");
    await field.blur();
    assert.equal(await field.inputValue(), "65000");
    assert.equal(await button("64K").getAttribute("aria-pressed"), "false");
    await field.fill("122.5");
    await win.getByText(/Enter a whole number/).waitFor();
    await button("Reset").click();
    await until(async () => (await field.inputValue()) === "2048", "resetting the context length");

    const files = ["first.txt", "second.md", "third.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("Contents of " + name) }));
    await win.click('a[href="#/chat"]');
    await win.locator('main input[type="file"][multiple]').setInputFiles(files);
    for (const file of files) await button("Remove " + file.name).waitFor();
    await win.click('a[href="#/documents"]');
    await win.getByLabel("Collection name").fill("Regression files");
    await button("Create collection").click();
    await win.locator('main input[type="file"][multiple]').setInputFiles(files);
    for (const file of files) await button("Remove " + file.name).waitFor();
    assert.equal((await api("GET", "collections"))[0].documents.length, files.length);
  } finally {
    await live?.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
