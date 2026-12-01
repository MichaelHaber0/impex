import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export interface UsageRecord {
  userId: string;
  action: string;
  cost: number;
  timestamp: number;
}

export class ZeroCostEngine {
  private db: DatabaseSync;
  private platformBudget: number = 0.00; // $0 strict default

  constructor(db: DatabaseSync) {
    this.db = db;
    this.init();
  }

  private init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS usage_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        cost REAL NOT NULL,
        timestamp INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS blocked_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        reason TEXT NOT NULL,
        timestamp INTEGER NOT NULL
      );
    `);
  }

  public checkAndReserve(userId: string, action: string, estimatedCost: number = 0.00): boolean {
    if (estimatedCost > 0) {
      this.logBlocked(userId, action, `Requested cost $${estimatedCost} exceeds strict $0 zero-cost budget.`);
      return false;
    }
    // Atomic reservation for $0 cost
    this.db.prepare("INSERT INTO usage_audit (user_id, action, cost, timestamp) VALUES (?, ?, 0.00, ?)").run(userId, action, Date.now());
    return true;
  }

  public logBlocked(userId: string, action: string, reason: string) {
    this.db.prepare("INSERT INTO blocked_requests (user_id, action, reason, timestamp) VALUES (?, ?, ?, ?)").run(userId, action, reason, Date.now());
  }

  public getUsageSummary() {
    const totalRequests = this.db.prepare("SELECT COUNT(*) as count FROM usage_audit").get() as { count: number };
    const totalBlocked = this.db.prepare("SELECT COUNT(*) as count FROM blocked_requests").get() as { count: number };
    const blockedList = this.db.prepare("SELECT user_id, action, reason, timestamp FROM blocked_requests ORDER BY timestamp DESC LIMIT 50").all();
    const auditList = this.db.prepare("SELECT user_id, action, cost, timestamp FROM usage_audit ORDER BY timestamp DESC LIMIT 50").all();

    return {
      platformBudget: this.platformBudget,
      totalRequests: totalRequests.count,
      totalBlocked: totalBlocked.count,
      remainingAllowance: 0.00, // Strictly $0 free tier allowance
      auditLog: auditList,
      blockedRequests: blockedList
    };
  }
}
