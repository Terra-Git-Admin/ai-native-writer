#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const Database = require("better-sqlite3");

const fromIndex = process.argv.indexOf("--from");
const from = fromIndex >= 0 ? Math.floor(Date.parse(process.argv[fromIndex + 1]) / 1000) : null;
const paths = process.argv.slice(2).filter((value, index, all) => value !== "--from" && all[index - 1] !== "--from");
if (!paths.length) throw new Error("Provide one or more SQLite database paths");
if (fromIndex >= 0 && !Number.isFinite(from)) throw new Error("Invalid --from value");

for (const filename of paths) {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    db.pragma("query_only = ON");
    const has = (name) => db.prepare("select count(*) as rows from sqlite_master where type = 'table' and name = ?").get(name).rows > 0;
    const one = (sql, values = []) => db.prepare(sql).get(...values);
    const row = {
      path: filename,
      queryOnly: db.pragma("query_only", { simple: true }),
      sessions: has("plot_lab_sessions") ? one("select count(*) as rows, max(created_at) as max_created_at from plot_lab_sessions") : null,
      plotLineages: has("content_lineages") ? one("select count(*) as rows, max(created_at) as max_created_at from content_lineages where artifact_type = 'plot_lab_plot'") : null,
      plotSnapshots: has("content_text_snapshots") ? one("select count(*) as rows, max(created_at) as max_created_at from content_text_snapshots where artifact_type = 'plot_lab_plot'") : null,
      windowPlotSnapshots: from !== null && has("content_text_snapshots") ? one("select count(*) as rows from content_text_snapshots where artifact_type = 'plot_lab_plot' and created_at >= ?", [from]) : null,
    };
    console.log(JSON.stringify(row));
  } finally {
    db.close();
  }
}
