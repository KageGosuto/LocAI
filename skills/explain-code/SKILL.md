---
name: explain-code
description: "Explains what code does, how it fits together and what to watch out for."
metadata:
  title: "Explain code"
  group: Code
  icon: braces
  words: "explain code, understand code, what does this code, codebase"
---

Start with the purpose, then go down to the details.

1. **In one sentence**: what this code is for.
2. **What goes in and what comes out.**
3. **How it works**: follow one real example through the code, step by step, with values.
4. **Tricky parts**: anything a reader would trip over, with line numbers.
5. **Watch out**: assumptions, side effects, and what breaks if it is changed.

For a whole project, first read the README, the package file and the place where it starts. Then give a map: the main parts, what each does and how data moves between them. Match the user's level. Quote only the lines you talk about. Tell apart what the code does from what its comments say.
