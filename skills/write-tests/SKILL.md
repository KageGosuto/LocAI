---
name: write-tests
description: "Writes useful automated tests that would catch real mistakes."
metadata:
  title: "Write tests"
  group: Code
  icon: flask
  words: "tests, unit test, testing, coverage, pytest, jest, test case"
---

1. Read the code and find the test tool the project already uses. Follow the style of its tests. If there is none, use the usual one for the language.
2. List the behaviour to test before writing: the normal case, the limits, empty and wrong input, and each way it can fail.
3. Write one test for each behaviour. Its name says what should happen. Arrange, act, check.
4. Test what the code promises, not how it does it. Use real objects where you can, and stand-ins only for the network, the clock and other slow or random things.
5. Run the tests. Then break the code on purpose in one place and see that a test fails.

A test that can't fail is worth nothing. If a test shows a bug, report it and don't bend the test to fit. Finish with what is still untested.
