import { config as dotenvConfig } from "dotenv";
import type { PipelineConfig } from "../types/index.js";

dotenvConfig();

function env(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  return raw ? parseInt(raw, 10) : fallback;
}

function envBool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (!raw) return fallback;
  return raw === "true" || raw === "1";
}

function envList(key: string, fallback: string[] = []): string[] {
  const raw = process.env[key];
  if (!raw) return fallback;
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export function loadConfig(): PipelineConfig {
  return {
    search: {
      query: env(
        "DEFAULT_SEARCH_QUERY",
        "cybersecurity AI agents CTO CISO VP Engineering"
      ),
      industries: envList("TARGET_INDUSTRIES", [
        "Computer & Network Security",
        "Information Technology",
        "Artificial Intelligence",
      ]),
      companySizes: envList("TARGET_COMPANY_SIZES", [
        "11-50",
        "51-200",
        "201-500",
      ]),
      titles: envList("TARGET_TITLES", [
        "CTO",
        "CISO",
        "VP Engineering",
        "Head of Security",
        "Chief Security Officer",
        "VP Product",
      ]),
      locations: envList("TARGET_LOCATIONS", [
        "United States",
        "United Kingdom",
        "Canada",
      ]),
      maxResults: envInt("MAX_SEARCH_RESULTS", 200),
      useSalesNavigator: envBool("USE_SALES_NAVIGATOR", false),
    },
    qualification: {
      minScore: envInt("MIN_QUALIFICATION_SCORE", 50),
      weights: {
        titleRelevance: 25,
        companyFit: 25,
        industryMatch: 20,
        engagementSignals: 15,
        connectionProximity: 15,
      },
      excludeCompanies: envList("EXCLUDE_COMPANIES"),
      excludeTitles: envList("EXCLUDE_TITLES"),
      requireEmail: envBool("REQUIRE_EMAIL", false),
    },
    outreach: {
      valueProp: env(
        "VALUE_PROPOSITION",
        "We help companies secure their AI agents, MCPs, and LLM integrations with frictionless, zero-config security."
      ),
      companyName: env("COMPANY_NAME", "YourStartup"),
      senderName: env("YOUR_NAME", ""),
      senderTitle: env("YOUR_TITLE", ""),
      senderLinkedInUrl: env("YOUR_LINKEDIN_URL", ""),
      tone: (process.env.OUTREACH_TONE as "professional" | "casual" | "consultative") ?? "consultative",
      maxConnectionNoteLength: 300,
      maxMessageLength: 1900,
      autoSend: envBool("AUTO_SEND", false),
    },
    rateLimits: {
      maxConnectionsPerDay: envInt("MAX_CONNECTIONS_PER_DAY", 15),
      maxMessagesPerDay: envInt("MAX_MESSAGES_PER_DAY", 25),
      maxSearchesPerDay: envInt("MAX_SEARCHES_PER_DAY", 30),
      actionDelayMs: envInt("ACTION_DELAY_MS", 3000),
      jitterPercent: 30,
    },
    browser: {
      headless: envBool("BROWSER_HEADLESS", true),
      slowMo: envInt("BROWSER_SLOW_MO", 500),
      userDataDir: env("CHROME_USER_DATA_DIR", "./data/chrome-profile"),
      sessionCookie: process.env.LINKEDIN_SESSION_COOKIE ?? null,
    },
  };
}
