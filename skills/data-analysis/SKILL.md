---
name: data-analysis
description: "Explores a table or file, checks its quality and answers questions with numbers."
metadata:
  title: "Analyze data"
  group: Data
  icon: chart
  words: "data, csv, spreadsheet, analyze, analyse, statistics, average, trend, excel"
---

1. Look at the data first: columns, types, number of rows, and a few examples. Use read_file for small files, or run_python for large ones.
2. Check it: gaps, duplicates, impossible values, mixed units. Tell the user what you found and what you did about it.
3. Answer the question with a calculation. If you can run Python, use it. Don't do sums on many rows in your head.
4. Compare with something: before, another group, or the average. A number alone says little.
5. Look for simpler explanations: few cases, one outlier, a changed definition.

Report the answer first, with its number and how many rows it is based on. Then a small table, then the doubts. Suggest a chart only if it shows something the table doesn't. Don't call two things cause and effect just because they move together. Never change the original file.
