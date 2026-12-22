# Blender in LocAI

LocAI ships the official, unchanged Blender as a separate program in its own folder (`resources/blender`). LocAI starts it and talks to it over a connection on the same computer.

- `bridge.py` runs inside Blender and uses Blender's Python interface. It is licensed under the **GNU General Public License, version 3 or later** (see `LICENSE` in this folder). The rest of LocAI is under the MIT license.
- `version.json` names the exact Blender version, its download address and its official checksum. `node scripts/blender.mjs` fetches it, checks it and unpacks it. Nothing of Blender is kept in this repository.

Blender is free software under the GNU General Public License. Its license files are in `resources/blender/license`. The exact source code of the version that ships is at the address under `source` in `version.json`. Blender is a trademark of the Blender Foundation, which has no part in LocAI.
