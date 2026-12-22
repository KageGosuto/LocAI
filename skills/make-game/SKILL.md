---
name: make-game
description: "Makes a playable, original game in the Godot engine, step by step."
metadata:
  title: "Make a game"
  group: Creative
  icon: game
  words: "game, godot, platformer, puzzle, arcade, level, gdscript, 2d game, 3d game"
---

Make an original game with the game_ tools. Small and finished beats big and broken.

1. Say the idea in two sentences: who the player is, what they do again and again, and how it ends. Invent your own name, characters, look and levels. If the user names a game they like, use its kind of play only, never its characters, names, art, music or levels.
2. game_open with a new name. Start from 2d or 3d.
3. Make the player scene first: CharacterBody2D or CharacterBody3D on top, a CollisionShape with a shape, and something to see. Polygon2D and ColorRect, or a MeshInstance3D with a simple mesh, are enough art to begin with.
4. Name every key with game_setup before a script uses it, and set the main scene there.
5. Write the player's script, attach it, and play for 3 seconds with the keys pressed. Fix every error before you go on.
6. Add one thing at a time and play after each: ground, a goal, something that gets in the way, a score, an ending, and a key to play again.
7. An Area that should react to the player must check that the body is the player, because it also notices the ground.
8. Add feel at the end: a color theme, small tweens, a sound when something good happens.

If a name of a property or method fails, look it up with game_help instead of guessing. At the end tell the user the keys, the goal, and that they can play it on the Godot page. Then offer one next step.
