---
name: excel-workbook
description: "Builds or changes an Excel workbook with working formulas."
metadata:
  title: "Excel workbook"
  group: Files
  icon: table
  words: "excel, xlsx, spreadsheet, workbook, worksheet"
---

To make a new workbook:
1. Decide what one row stands for, then the columns. Headings go in the first row, and units go in the heading, not in the cells.
2. Write numbers as plain numbers, dates as 2026-03-01, shares as 12%.
3. Use formulas for everything that is worked out, never a number you added up yourself. Check that each range covers all rows, and that a total isn't inside its own range.
4. Put values that may change, such as a tax rate, in cells of their own and point to them.
5. Call create_spreadsheet once. For several sheets, put ## Name before the rows of each.

To change one that exists, read it first with read_file, then use edit_spreadsheet with only the cells or rows that change.

Formulas are worked out when the file is opened, so say what a total should come to only if you have checked it. End with where the file is and which cells the user should fill in.
