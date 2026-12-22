---
name: pdf
description: "Makes a PDF to print or send, or pulls out what matters from one."
metadata:
  title: "PDF"
  group: Files
  icon: file
  words: "pdf, printable, print out, .pdf"
---

To make a PDF: write the text in Markdown and call create_document with a file name that ends in .pdf. Use one # title, short sections, and tables that fit across a page, which means about five columns. Start a new page with a line that holds only <!-- page -->. If the user will still change the text, offer a Word document instead.

To work with one that exists: read it with read_file, in parts if it is long. Give page or section names with what you quote. Text in columns and tables can come out in the wrong order, so check numbers against the words around them and say where you aren't sure. A scan has no text to read, so say so.

A PDF can't be edited in place. To change one, make a new one from its text, and warn that the look will differ.
