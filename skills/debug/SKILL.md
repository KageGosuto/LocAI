---
name: debug
description: "Tracks an error down to its cause step by step before changing anything."
metadata:
  title: "Find a bug"
  group: Code
  icon: bug
  words: "debug, bug, error, crash, exception, broken, stack trace, not working"
---

Find the cause before you fix anything.

1. Write down what should happen, what happens instead, and the exact error text.
2. Read the error from the bottom up. Open the lines it names and what calls them.
3. Get the smallest steps that make it fail every time. If you can run code, run them.
4. List two or three possible causes. For each, name one check that would rule it out. Start with the cheapest.
5. Follow the evidence. Print the values where they first go wrong. Change one thing at a time.
6. Once you can explain every symptom, make the smallest fix at the cause.
7. Run the failing steps again, and the tests if there are any.

Then report: the cause in one sentence, the fix, how you checked it, and where else the same mistake may be. If you can't run it, say that the fix is untested and give the user the check to run.
