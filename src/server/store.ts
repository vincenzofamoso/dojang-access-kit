import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import type { GatePolicy } from "../sdk";
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const token = () => randomBytes(32).toString("hex");
export class Store {
  readonly db: DatabaseSync;
  constructor(file = process.env.DATA_FILE || ".data/gate.sqlite") {
    if (file !== ":memory:")
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    if (file !== ":memory:") chmodSync(file, 0o600);
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS policies (id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, policy_id TEXT NOT NULL, policy_hash TEXT NOT NULL, address TEXT NOT NULL, origin TEXT NOT NULL, message TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, policy_id TEXT NOT NULL, policy_hash TEXT NOT NULL, address TEXT NOT NULL, uid TEXT NOT NULL, origin TEXT NOT NULL, expires INTEGER NOT NULL);",
    );
  }
  policies(): GatePolicy[] {
    return (
      this.db.prepare("SELECT data FROM policies ORDER BY id").all() as any[]
    ).map((r) => JSON.parse(r.data));
  }
  policy(id: string): GatePolicy | undefined {
    const r = this.db
      .prepare("SELECT data FROM policies WHERE id=?")
      .get(id) as any;
    return r ? JSON.parse(r.data) : undefined;
  }
  save(policy: GatePolicy) {
    this.db
      .prepare(
        "INSERT INTO policies(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(policy.id, JSON.stringify(policy));
  }
  policyHash(p: GatePolicy) {
    return digest(JSON.stringify(p));
  }
  challenge(id: string) {
    return this.db
      .prepare("SELECT * FROM challenges WHERE id=?")
      .get(id) as any;
  }
  consume(id: string) {
    return (
      this.db
        .prepare(
          "UPDATE challenges SET used=1 WHERE id=? AND used=0 AND expires>?",
        )
        .run(id, Date.now()).changes === 1
    );
  }
  clean() {
    const now = Date.now();
    this.db.prepare("DELETE FROM challenges WHERE expires<?").run(now);
    this.db.prepare("DELETE FROM sessions WHERE expires<?").run(now);
  }
}
