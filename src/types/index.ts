// ─── Prospect Types ────────────────────────────────────────────

export type ProspectStatus =
  | "discovered"       // Found via search
  | "researched"       // Internet research completed
  | "qualified"        // Passes scoring threshold
  | "disqualified"     // Below threshold or excluded
  | "connection_sent"  // LinkedIn connection request sent
  | "connected"        // Connection accepted
  | "message_sent"     // Outreach message sent
  | "replied"          // Prospect replied
  | "meeting_booked"   // Meeting scheduled
  | "not_interested"   // Prospect declined
  | "error";           // Processing error

export interface Prospect {
  id: string;
  linkedinUrl: string;
  linkedinId: string | null;
  firstName: string;
  lastName: string;
  fullName: string;
  headline: string | null;
  title: string | null;
  company: string | null;
  companyUrl: string | null;
  companySize: string | null;
  industry: string | null;
  location: string | null;
  profileImageUrl: string | null;
  connectionDegree: number | null; // 1st, 2nd, 3rd
  mutualConnections: number | null;
  status: ProspectStatus;
  score: number | null;          // 0-100 qualification score
  scoreBreakdown: ScoreBreakdown | null;
  tags: string[];
  discoveredAt: string;
  researchedAt: string | null;
  connectionSentAt: string | null;
  connectedAt: string | null;
  messageSentAt: string | null;
  repliedAt: string | null;
  lastError: string | null;
}

export interface ScoreBreakdown {
  titleRelevance: number;     // 0-25
  companyFit: number;         // 0-25
  industryMatch: number;      // 0-20
  engagementSignals: number;  // 0-15
  connectionProximity: number; // 0-15
}

// ─── Research Types ───────────────────────────────────────────

export interface ProspectResearch {
  id: string;
  prospectId: string;
  linkedinSummary: string | null;
  linkedinActivity: LinkedInActivity[];
  companyInfo: CompanyInfo | null;
  webPresence: WebPresence[];
  painPoints: string[];
  talkingPoints: string[];
  personalizedAngle: string | null;
  researchedAt: string;
  rawData: string; // JSON blob of all raw research data
}

export interface LinkedInActivity {
  type: "post" | "comment" | "article" | "share" | "reaction";
  content: string;
  date: string | null;
  url: string | null;
  engagement: number | null;
}

export interface CompanyInfo {
  name: string;
  description: string | null;
  website: string | null;
  employeeCount: string | null;
  industry: string | null;
  founded: string | null;
  specialties: string[];
  recentNews: string[];
  techStack: string[];
  fundingStage: string | null;
}

export interface WebPresence {
  source: string; // "twitter", "github", "blog", "podcast", "news"
  url: string;
  summary: string;
  relevance: number; // 0-10
}

// ─── Message Types ────────────────────────────────────────────

export interface OutreachMessage {
  id: string;
  prospectId: string;
  type: "connection_note" | "first_message" | "follow_up_1" | "follow_up_2";
  subject: string | null;
  body: string;
  generatedAt: string;
  sentAt: string | null;
  status: "draft" | "approved" | "sent" | "failed";
  llmModel: string;
  promptVersion: string;
}

// ─── Configuration Types ──────────────────────────────────────

export interface PipelineConfig {
  search: SearchConfig;
  qualification: QualificationConfig;
  outreach: OutreachConfig;
  rateLimits: RateLimitConfig;
  browser: BrowserConfig;
}

export interface SearchConfig {
  query: string;
  industries: string[];
  companySizes: string[];
  titles: string[];
  locations: string[];
  maxResults: number;
  useSalesNavigator: boolean;
}

export interface QualificationConfig {
  minScore: number; // 0-100, prospects below this are disqualified
  weights: ScoreBreakdown; // Weight for each scoring dimension
  excludeCompanies: string[];
  excludeTitles: string[];
  requireEmail: boolean;
}

export interface OutreachConfig {
  valueProp: string;
  companyName: string;
  senderName: string;
  senderTitle: string;
  senderLinkedInUrl: string;
  tone: "professional" | "casual" | "consultative";
  maxConnectionNoteLength: number; // LinkedIn limit: 300 chars
  maxMessageLength: number;
  autoSend: boolean; // If false, messages are drafts requiring approval
}

export interface RateLimitConfig {
  maxConnectionsPerDay: number;
  maxMessagesPerDay: number;
  maxSearchesPerDay: number;
  actionDelayMs: number;
  jitterPercent: number; // ±% randomization on delays
}

export interface BrowserConfig {
  headless: boolean;
  slowMo: number;
  userDataDir: string;
  sessionCookie: string | null;
}

// ─── Pipeline Event Types ─────────────────────────────────────

export type PipelineEventType =
  | "prospect_discovered"
  | "prospect_researched"
  | "prospect_qualified"
  | "prospect_disqualified"
  | "connection_sent"
  | "connection_accepted"
  | "message_generated"
  | "message_sent"
  | "reply_detected"
  | "error"
  | "rate_limit_hit"
  | "pipeline_started"
  | "pipeline_paused"
  | "pipeline_completed";

export interface PipelineEvent {
  type: PipelineEventType;
  prospectId?: string;
  data?: Record<string, unknown>;
  timestamp: string;
}

export type PipelineEventHandler = (event: PipelineEvent) => void | Promise<void>;
