import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { eq, and, sql, lte, gte, isNull, desc } from "drizzle-orm";
import { nanoid } from "nanoid";
import * as schema from "./schema.js";
import type {
  Prospect,
  ProspectStatus,
  ProspectResearch,
  OutreachMessage,
  PipelineEvent,
} from "../types/index.js";

let _db: ReturnType<typeof drizzle> | null = null;
let _sqlite: Database.Database | null = null;

export function getDb(dbPath: string = "./data/prospects.db") {
  if (!_db) {
    _sqlite = new Database(dbPath);
    _sqlite.pragma("journal_mode = WAL");
    _sqlite.pragma("foreign_keys = ON");
    _db = drizzle(_sqlite, { schema });

    // Create tables if they don't exist
    _sqlite.exec(`
      CREATE TABLE IF NOT EXISTS prospects (
        id TEXT PRIMARY KEY,
        linkedin_url TEXT NOT NULL UNIQUE,
        linkedin_id TEXT,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        full_name TEXT NOT NULL,
        headline TEXT,
        title TEXT,
        company TEXT,
        company_url TEXT,
        company_size TEXT,
        industry TEXT,
        location TEXT,
        profile_image_url TEXT,
        connection_degree INTEGER,
        mutual_connections INTEGER,
        status TEXT NOT NULL DEFAULT 'discovered',
        score REAL,
        score_breakdown TEXT,
        tags TEXT DEFAULT '[]',
        discovered_at TEXT NOT NULL,
        researched_at TEXT,
        connection_sent_at TEXT,
        connected_at TEXT,
        message_sent_at TEXT,
        replied_at TEXT,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS research (
        id TEXT PRIMARY KEY,
        prospect_id TEXT NOT NULL REFERENCES prospects(id),
        linkedin_summary TEXT,
        linkedin_activity TEXT DEFAULT '[]',
        company_info TEXT,
        web_presence TEXT DEFAULT '[]',
        pain_points TEXT DEFAULT '[]',
        talking_points TEXT DEFAULT '[]',
        personalized_angle TEXT,
        researched_at TEXT NOT NULL,
        raw_data TEXT DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        prospect_id TEXT NOT NULL REFERENCES prospects(id),
        type TEXT NOT NULL,
        subject TEXT,
        body TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        sent_at TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        llm_model TEXT NOT NULL,
        prompt_version TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_stats (
        date TEXT PRIMARY KEY,
        searches_run INTEGER DEFAULT 0,
        prospects_found INTEGER DEFAULT 0,
        prospects_researched INTEGER DEFAULT 0,
        connections_sent INTEGER DEFAULT 0,
        connections_accepted INTEGER DEFAULT 0,
        messages_sent INTEGER DEFAULT 0,
        replies_received INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS pipeline_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        prospect_id TEXT,
        data TEXT,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_prospects_status ON prospects(status);
      CREATE INDEX IF NOT EXISTS idx_prospects_score ON prospects(score);
      CREATE INDEX IF NOT EXISTS idx_messages_prospect ON messages(prospect_id);
      CREATE INDEX IF NOT EXISTS idx_research_prospect ON research(prospect_id);
      CREATE INDEX IF NOT EXISTS idx_pipeline_log_type ON pipeline_log(event_type);
    `);
  }
  return _db;
}

export function closeDb() {
  _sqlite?.close();
  _db = null;
  _sqlite = null;
}

// ─── Prospect CRUD ─────────────────────────────────────────────

export function upsertProspect(
  db: ReturnType<typeof drizzle>,
  data: Omit<Prospect, "id" | "discoveredAt" | "status"> & {
    id?: string;
    status?: ProspectStatus;
  }
): string {
  const id = data.id ?? nanoid();
  const now = new Date().toISOString();

  db.insert(schema.prospects)
    .values({
      id,
      linkedinUrl: data.linkedinUrl,
      linkedinId: data.linkedinId ?? null,
      firstName: data.firstName,
      lastName: data.lastName,
      fullName: data.fullName,
      headline: data.headline ?? null,
      title: data.title ?? null,
      company: data.company ?? null,
      companyUrl: data.companyUrl ?? null,
      companySize: data.companySize ?? null,
      industry: data.industry ?? null,
      location: data.location ?? null,
      profileImageUrl: data.profileImageUrl ?? null,
      connectionDegree: data.connectionDegree ?? null,
      mutualConnections: data.mutualConnections ?? null,
      status: data.status ?? "discovered",
      score: data.score ?? null,
      scoreBreakdown: data.scoreBreakdown
        ? JSON.stringify(data.scoreBreakdown)
        : null,
      tags: JSON.stringify(data.tags ?? []),
      discoveredAt: now,
    })
    .onConflictDoUpdate({
      target: schema.prospects.linkedinUrl,
      set: {
        headline: data.headline ?? undefined,
        title: data.title ?? undefined,
        company: data.company ?? undefined,
        industry: data.industry ?? undefined,
        location: data.location ?? undefined,
      },
    })
    .run();

  return id;
}

export function updateProspectStatus(
  db: ReturnType<typeof drizzle>,
  prospectId: string,
  status: ProspectStatus,
  extra: Partial<typeof schema.prospects.$inferInsert> = {}
): void {
  db.update(schema.prospects)
    .set({ status, ...extra })
    .where(eq(schema.prospects.id, prospectId))
    .run();
}

export function getProspectsByStatus(
  db: ReturnType<typeof drizzle>,
  status: ProspectStatus,
  limit: number = 50
) {
  return db
    .select()
    .from(schema.prospects)
    .where(eq(schema.prospects.status, status))
    .orderBy(desc(schema.prospects.score))
    .limit(limit)
    .all();
}

export function getProspectByUrl(
  db: ReturnType<typeof drizzle>,
  url: string
) {
  return db
    .select()
    .from(schema.prospects)
    .where(eq(schema.prospects.linkedinUrl, url))
    .get();
}

// ─── Research CRUD ─────────────────────────────────────────────

export function saveResearch(
  db: ReturnType<typeof drizzle>,
  data: ProspectResearch
): void {
  db.insert(schema.research)
    .values({
      id: data.id,
      prospectId: data.prospectId,
      linkedinSummary: data.linkedinSummary,
      linkedinActivity: JSON.stringify(data.linkedinActivity),
      companyInfo: data.companyInfo ? JSON.stringify(data.companyInfo) : null,
      webPresence: JSON.stringify(data.webPresence),
      painPoints: JSON.stringify(data.painPoints),
      talkingPoints: JSON.stringify(data.talkingPoints),
      personalizedAngle: data.personalizedAngle,
      researchedAt: data.researchedAt,
      rawData: data.rawData,
    })
    .run();
}

export function getResearchForProspect(
  db: ReturnType<typeof drizzle>,
  prospectId: string
) {
  return db
    .select()
    .from(schema.research)
    .where(eq(schema.research.prospectId, prospectId))
    .get();
}

// ─── Messages CRUD ────────────────────────────────────────────

export function saveMessage(
  db: ReturnType<typeof drizzle>,
  data: OutreachMessage
): void {
  db.insert(schema.messages)
    .values({
      id: data.id,
      prospectId: data.prospectId,
      type: data.type,
      subject: data.subject,
      body: data.body,
      generatedAt: data.generatedAt,
      sentAt: data.sentAt,
      status: data.status,
      llmModel: data.llmModel,
      promptVersion: data.promptVersion,
    })
    .run();
}

export function getMessagesForProspect(
  db: ReturnType<typeof drizzle>,
  prospectId: string
) {
  return db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.prospectId, prospectId))
    .all();
}

export function updateMessageStatus(
  db: ReturnType<typeof drizzle>,
  messageId: string,
  status: string,
  sentAt?: string
): void {
  db.update(schema.messages)
    .set({ status, sentAt: sentAt ?? null })
    .where(eq(schema.messages.id, messageId))
    .run();
}

// ─── Daily Stats ──────────────────────────────────────────────

export function getTodayStats(db: ReturnType<typeof drizzle>) {
  const today = new Date().toISOString().split("T")[0];
  let stats = db
    .select()
    .from(schema.dailyStats)
    .where(eq(schema.dailyStats.date, today))
    .get();

  if (!stats) {
    db.insert(schema.dailyStats).values({ date: today }).run();
    stats = db
      .select()
      .from(schema.dailyStats)
      .where(eq(schema.dailyStats.date, today))
      .get()!;
  }
  return stats;
}

export function incrementDailyStat(
  db: ReturnType<typeof drizzle>,
  field: keyof typeof schema.dailyStats.$inferInsert,
  amount: number = 1
): void {
  const today = new Date().toISOString().split("T")[0];
  getTodayStats(db); // Ensure row exists
  db.run(
    sql`UPDATE daily_stats SET ${sql.identifier(
      field as string
    )} = ${sql.identifier(field as string)} + ${amount} WHERE date = ${today}`
  );
}

// ─── Pipeline Log ─────────────────────────────────────────────

export function logPipelineEvent(
  db: ReturnType<typeof drizzle>,
  event: PipelineEvent
): void {
  db.insert(schema.pipelineLog)
    .values({
      eventType: event.type,
      prospectId: event.prospectId ?? null,
      data: event.data ? JSON.stringify(event.data) : null,
      timestamp: event.timestamp,
    })
    .run();
}
