import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";

export const prospects = sqliteTable("prospects", {
  id: text("id").primaryKey(),
  linkedinUrl: text("linkedin_url").notNull().unique(),
  linkedinId: text("linkedin_id"),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  fullName: text("full_name").notNull(),
  headline: text("headline"),
  title: text("title"),
  company: text("company"),
  companyUrl: text("company_url"),
  companySize: text("company_size"),
  industry: text("industry"),
  location: text("location"),
  profileImageUrl: text("profile_image_url"),
  connectionDegree: integer("connection_degree"),
  mutualConnections: integer("mutual_connections"),
  status: text("status").notNull().default("discovered"),
  score: real("score"),
  scoreBreakdown: text("score_breakdown"), // JSON
  tags: text("tags").default("[]"),        // JSON array
  discoveredAt: text("discovered_at").notNull(),
  researchedAt: text("researched_at"),
  connectionSentAt: text("connection_sent_at"),
  connectedAt: text("connected_at"),
  messageSentAt: text("message_sent_at"),
  repliedAt: text("replied_at"),
  lastError: text("last_error"),
});

export const research = sqliteTable("research", {
  id: text("id").primaryKey(),
  prospectId: text("prospect_id")
    .notNull()
    .references(() => prospects.id),
  linkedinSummary: text("linkedin_summary"),
  linkedinActivity: text("linkedin_activity").default("[]"), // JSON
  companyInfo: text("company_info"),                          // JSON
  webPresence: text("web_presence").default("[]"),            // JSON
  painPoints: text("pain_points").default("[]"),              // JSON
  talkingPoints: text("talking_points").default("[]"),        // JSON
  personalizedAngle: text("personalized_angle"),
  researchedAt: text("researched_at").notNull(),
  rawData: text("raw_data").default("{}"),
});

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  prospectId: text("prospect_id")
    .notNull()
    .references(() => prospects.id),
  type: text("type").notNull(), // connection_note, first_message, follow_up_1, follow_up_2
  subject: text("subject"),
  body: text("body").notNull(),
  generatedAt: text("generated_at").notNull(),
  sentAt: text("sent_at"),
  status: text("status").notNull().default("draft"),
  llmModel: text("llm_model").notNull(),
  promptVersion: text("prompt_version").notNull(),
});

export const dailyStats = sqliteTable("daily_stats", {
  date: text("date").primaryKey(), // YYYY-MM-DD
  searchesRun: integer("searches_run").default(0),
  prospectsFound: integer("prospects_found").default(0),
  prospectsResearched: integer("prospects_researched").default(0),
  connectionsSent: integer("connections_sent").default(0),
  connectionsAccepted: integer("connections_accepted").default(0),
  messagesSent: integer("messages_sent").default(0),
  repliesReceived: integer("replies_received").default(0),
});

export const pipelineLog = sqliteTable("pipeline_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  eventType: text("event_type").notNull(),
  prospectId: text("prospect_id"),
  data: text("data"),
  timestamp: text("timestamp").notNull(),
});
