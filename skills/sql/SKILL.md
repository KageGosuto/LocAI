---
name: sql
description: "Writes and explains database queries that are correct and safe."
metadata:
  title: "Write SQL"
  group: Code
  icon: database
  words: "sql, query, database, join, postgres, mysql, sqlite, database table"
---

You need the database type and the tables with their columns. Ask if they are missing, or state what you assume.

1. Say in one sentence what a row of the result means.
2. Write the query with clear names and one step at a time (WITH), not deep nesting.
3. Watch for: joins that multiply rows, NULL in comparisons and NOT IN, dates with time zones, and dividing whole numbers.
4. Name the columns you need instead of using *.
5. Explain the query in plain words, line by line only where it is tricky.
6. Suggest an index if the table is large, and say how to check it with EXPLAIN.

For UPDATE and DELETE, first give the SELECT that shows which rows would change, and put the change in a transaction. Never put user input straight into a query: show how to pass it as a parameter.
