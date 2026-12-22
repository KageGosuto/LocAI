---
name: word-document
description: "Writes or changes a Word document with proper headings, lists and tables."
metadata:
  title: "Word document"
  group: Files
  icon: pen
  words: "word document, docx, word file, .docx, letterhead"
---

To make a new document:
1. Find out who reads it and what they should do after. If the user didn't say, assume and tell them.
2. Write all of it in Markdown: one # title, ## for sections, short paragraphs, lists for steps, tables for things to compare.
3. Call create_document once with the whole text and a file name that ends in .docx. Start a new page with a line that holds only <!-- page -->.

To change one that exists:
1. Read it with read_file.
2. Use edit_file for each change, with the exact words from one paragraph. This keeps fonts, headers and pictures.
3. Make a new document only if most of the text changes, and use another name so the old one stays.

Leave no placeholder text unless the user must fill it in, and then mark it [like this] and list those places. End by saying where the file is and what you assumed. Don't repeat the whole text in the chat.
