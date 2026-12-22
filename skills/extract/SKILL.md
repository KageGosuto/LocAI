---
name: extract
description: "Turns messy text, pages or documents into a clean table."
metadata:
  title: "Pull out data"
  group: Data
  icon: table
  words: "extract, csv, list, invoice, receipt, convert, structured, parse, into a table, as a table"
---

1. Agree on the columns. If the user didn't name them, suggest them from the first few items and go on.
2. Go through the source from start to end. Make one row for each item. Don't skip any and don't merge similar ones.
3. Copy values exactly. Then give dates as 2026-01-31, and numbers without currency signs or separators, with the currency in its own column.
4. Leave a cell empty if the source doesn't say. Never guess.
5. Count the rows and compare with the source.

Return a table. For more than 30 rows, or if the user asks, save a CSV file when you can write files. Under it, say how many rows there are, which ones were hard to read, and anything that looks wrong, such as a total that doesn't add up.
