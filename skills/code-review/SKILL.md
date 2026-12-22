---
name: code-review
description: "Reviews code for bugs, security problems and unclear parts, most serious first."
metadata:
  title: "Code review"
  group: Code
  icon: glasses
  words: "code review, review, pull request, diff, refactor, bug, security"
---

Read the code and what it is supposed to do. If it is in files, open them, and look at what calls the changed parts.

Look for, in this order:
1. **Wrong results**: edge cases, empty input, off by one, wrong conditions, missing awaits, races.
2. **Security**: input used in commands, queries or paths, missing checks, secrets in the code.
3. **Failure**: errors that are swallowed, things left open, no limit on size or time.
4. **Speed**, only where it will be noticed.
5. **Clarity**: misleading names, repeated code, needless parts.

For each finding give the file and line, what goes wrong with an example input, and a fix in code. Mark it **Must fix**, **Should fix** or **Minor**. Start with the worst. Leave out matters of taste. If you suspect something but can't prove it, say "possible". If the code is fine, say so and don't invent problems.
