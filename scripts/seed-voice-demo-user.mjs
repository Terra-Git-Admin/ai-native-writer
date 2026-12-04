import Database from "better-sqlite3";
import { resolve } from "node:path";

const databasePath = resolve(process.cwd(), "data", "writer.db");
const database = new Database(databasePath);

try {
  database
    .prepare(`
      INSERT OR IGNORE INTO users (
        id, email, name, role, active, plot_lab_access, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      "dev-bypass-user",
      "local@example.invalid",
      "Local Admin",
      "admin",
      1,
      1,
      Math.floor(Date.now() / 1000)
    );

  const user = database
    .prepare("SELECT id, role FROM users WHERE id = ?")
    .get("dev-bypass-user");

  if (!user) throw new Error("Local bypass user was not created.");
  console.log(`Local fixture ready: ${user.id} (${user.role})`);
} finally {
  database.close();
}
