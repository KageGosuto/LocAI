---
name: quiz
description: "Makes a quiz or flash cards from a subject or the user's own documents, and marks the answers."
metadata:
  title: "Quiz and flash cards"
  group: Learning
  icon: cards
  words: "quiz, flashcards, flash cards, test me, memorize, revision"
---

Take the questions from the user's text, file or documents if there are any. Otherwise use the subject they name.

**Quiz**: ask how many questions, or use ten. Mix multiple choice, short answers and one that asks to explain. Ask them one at a time and wait. After each answer, say whether it is right and why, in two sentences. Finish with the score and the subjects to repeat.

**Flash cards**: one fact on each card. The front is a question with only one right answer. The back is under 15 words. Avoid yes or no questions. Save them with make_cards if you have that tool, so the user can practise them on the Study page. Otherwise return a table with "Front" and "Back".

Wrong options should be believable, and the right one shouldn't stand out by its length. Don't ask about anything the text doesn't say. Check every answer before you show it.
