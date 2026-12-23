// Names the Blender and Godot that a version of LocAI ships with. scripts/latest.mjs uses it too, so it stands on its own.
import { createHash } from "node:crypto";
/** While this stays the same, an update can leave both programs where they are and is much smaller. */
export const partsId = (blender: any, godot: any) =>
  createHash("sha256").update(JSON.stringify([blender.win.sha256, godot.editor.win.sha512, Object.values(godot.templates.parts).map((p: any) => p.sha256), Object.values(godot.notices).map((p: any) => p.sha256)])).digest("hex").slice(0, 16);
