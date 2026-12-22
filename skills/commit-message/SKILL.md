---
name: commit-message
description: "Writes a clear Git commit or pull request text from the changes."
metadata:
  title: "Commit message"
  group: Code
  icon: commit
  words: "commit, git, pull request, changelog, release notes, commit message"
---

Look at the changes first. If you can run commands, use `git status` and `git diff --staged`. Look at recent messages with `git log -5` and follow their style.

- First line: what the change does, in the imperative ("Add", "Fix"), under 65 characters, without a full stop.
- Empty line.
- Then why it was needed and anything a reader would be surprised by. Skip what the diff already shows.

If the changes do several unrelated things, suggest separate commits.

For a pull request, write: what changes for the user, why, how it was tested, and what the reviewer should look at closely. For release notes, write from the user's side and leave out internal work. Never say that something was tested if you don't know. Don't commit or push unless the user asks.
