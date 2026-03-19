/**
 * Research Agent Skill
 *
 * For each qualified prospect, performs deep research:
 * 1. Scrapes their full LinkedIn profile + recent activity
 * 2. Searches the web for their presence (blog, Twitter, GitHub, news, podcasts)
 * 3. Researches their company
 * 4. Uses LLM to synthesize pain points, talking points, and personalized angles
 *
 * Pipeline stage: 2 (Qualified → Researched)
 */

import { nanoid } from "nanoid";
import { LinkedInBrowser } from "../../lib/linkedin-browser.js";
import {
  getDb,
  getProspectsByStatus,
  updateProspectStatus,
  saveResearch,
  logPipelineEvent,
} from "../../db/index.js";
import { loadConfig } from "../../config/index.js";
import { llmJson, llmComplete } from "../../utils/llm.js";
import { logger } from "../../utils/logger.js";
import { humanDelay } from "../../utils/rate-limiter.js";
import type {
  ProspectResearch,
  CompanyInfo,
  WebPresence,
  LinkedInActivity,
} from "../../types/index.js";

// ─── Web Research (via LLM with web search context) ─────────────

const RESEARCH_SYNTHESIS_PROMPT = `You are a sales research analyst for a cybersecurity startup that secures AI agents, MCPs, and LLM integrations with a frictionless, zero-config solution.

Given all the research data about a prospect, synthesize the following:

1. **painPoints** (array of strings): What security/AI challenges might they face? What problems could our product solve for them? Be specific to their role, company, and industry.

2. **talkingPoints** (array of strings): Conversation starters based on their recent activity, shared interests, or mutual connections. Things that show genuine interest in THEM.

3. **personalizedAngle** (string): The single best angle to approach this person. Why would THEY specifically benefit from our product? Reference something specific about them.

Respond ONLY with JSON:
{
  "painPoints": ["..."],
  "talkingPoints": ["..."],
  "personalizedAngle": "..."
}`;

const COMPANY_RESEARCH_PROMPT = `Given the following company name and any available information, provide a research summary.

Respond ONLY with JSON:
{
  "name": "<company name>",
  "description": "<what the company does>",
  "website": "<company website or null>",
  "employeeCount": "<estimated employee count or null>",
  "industry": "<industry>",
  "founded": "<year or null>",
  "specialties": ["<list of specialties>"],
  "recentNews": ["<any recent news items>"],
  "techStack": ["<known technologies they use>"],
  "fundingStage": "<seed/series A/B/C/public or null>"
}`;

async function researchCompany(companyName: string): Promise<CompanyInfo | null> {
  if (!companyName) return null;

  try {
    const prompt = `${COMPANY_RESEARCH_PROMPT}

Company: ${companyName}

Based on your knowledge, provide what you know about this company. If you don't know much, provide reasonable inferences based on the company name and common patterns. Mark unknowns as null.`;

    return await llmJson<CompanyInfo>(prompt);
  } catch (err) {
    logger.warn(`Company research failed for ${companyName}: ${(err as Error).message}`);
    return null;
  }
}

async function searchWebPresence(
  fullName: string,
  company: string | null
): Promise<WebPresence[]> {
  const searchContext = company
    ? `${fullName} ${company}`
    : fullName;

  const prompt = `You are a research assistant. For the person "${searchContext}", identify their likely web presence.

Based on your knowledge, list any known or likely online profiles, blogs, podcast appearances, conference talks, GitHub accounts, or media mentions.

Respond ONLY with JSON array:
[
  {
    "source": "<platform name>",
    "url": "<URL or 'unknown'>",
    "summary": "<what they posted/said/did there>",
    "relevance": <0-10 relevance to AI/cybersecurity topics>
  }
]

If you have no information, return an empty array [].`;

  try {
    return await llmJson<WebPresence[]>(prompt);
  } catch {
    return [];
  }
}

// ─── Main Research Function ─────────────────────────────────────

export async function researchProspect(
  prospectId: string,
  browser: LinkedInBrowser
): Promise<ProspectResearch> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);

  // Get prospect data
  const prospect = db.query.prospects.findFirst({
    where: (p, { eq }) => eq(p.id, prospectId),
  });

  if (!prospect) throw new Error(`Prospect ${prospectId} not found`);

  logger.info(`Researching: ${prospect.fullName} (${prospect.company})`);

  // 1. Scrape full LinkedIn profile
  const profile = await browser.scrapeProfile(prospect.linkedinUrl);
  await humanDelay(2000, 30);

  // 2. Scrape recent activity
  const activities = await browser.scrapeActivity(prospect.linkedinUrl);
  await humanDelay(2000, 30);

  const linkedinActivity: LinkedInActivity[] = activities.map((a) => ({
    type: a.type as LinkedInActivity["type"],
    content: a.content,
    date: a.date,
    url: null,
    engagement: null,
  }));

  // 3. LinkedIn summary from profile
  const linkedinSummary = [
    `**${profile.fullName}** — ${profile.headline}`,
    profile.about ? `\nAbout: ${profile.about}` : "",
    profile.experience.length
      ? `\nExperience:\n${profile.experience
          .slice(0, 5)
          .map((e) => `- ${e.title} at ${e.company} (${e.dates})`)
          .join("\n")}`
      : "",
    `\nLocation: ${profile.location}`,
    `Connections: ${profile.connectionCount}`,
  ]
    .filter(Boolean)
    .join("\n");

  // 4. Research company
  const companyInfo = await researchCompany(prospect.company ?? "");

  // 5. Search for web presence
  const webPresence = await searchWebPresence(
    prospect.fullName,
    prospect.company
  );

  // 6. Synthesize with LLM
  const synthesisInput = `${RESEARCH_SYNTHESIS_PROMPT}

## Prospect Data
- Name: ${prospect.fullName}
- Title: ${prospect.title ?? profile.headline}
- Company: ${prospect.company ?? "Unknown"}
- Industry: ${prospect.industry ?? companyInfo?.industry ?? "Unknown"}
- Location: ${prospect.location ?? profile.location}

## LinkedIn Profile Summary
${linkedinSummary}

## Recent LinkedIn Activity
${
  linkedinActivity.length
    ? linkedinActivity
        .slice(0, 5)
        .map((a) => `- [${a.type}] ${a.content.slice(0, 200)}`)
        .join("\n")
    : "No recent activity found."
}

## Company Info
${companyInfo ? JSON.stringify(companyInfo, null, 2) : "No company data available."}

## Web Presence
${
  webPresence.length
    ? webPresence
        .map((w) => `- ${w.source}: ${w.summary} (relevance: ${w.relevance}/10)`)
        .join("\n")
    : "No additional web presence found."
}

Our product: Frictionless, zero-config AI agent security for companies building with AI agents, MCPs, and LLM integrations.`;

  const synthesis = await llmJson<{
    painPoints: string[];
    talkingPoints: string[];
    personalizedAngle: string;
  }>(synthesisInput);

  // Build research object
  const researchData: ProspectResearch = {
    id: nanoid(),
    prospectId,
    linkedinSummary,
    linkedinActivity,
    companyInfo,
    webPresence,
    painPoints: synthesis.painPoints,
    talkingPoints: synthesis.talkingPoints,
    personalizedAngle: synthesis.personalizedAngle,
    researchedAt: new Date().toISOString(),
    rawData: JSON.stringify({
      profile,
      activities,
      companyInfo,
      webPresence,
    }),
  };

  // Save to DB
  saveResearch(db, researchData);
  updateProspectStatus(db, prospectId, "researched", {
    researchedAt: new Date().toISOString(),
    // Also update any fields we learned from full profile
    industry: companyInfo?.industry ?? prospect.industry,
    companySize: companyInfo?.employeeCount ?? prospect.companySize,
  });

  logPipelineEvent(db, {
    type: "prospect_researched",
    prospectId,
    data: {
      painPointsCount: synthesis.painPoints.length,
      talkingPointsCount: synthesis.talkingPoints.length,
      angle: synthesis.personalizedAngle.slice(0, 100),
    },
    timestamp: new Date().toISOString(),
  });

  logger.info(
    `Research complete for ${prospect.fullName}: ${synthesis.painPoints.length} pain points, angle: "${synthesis.personalizedAngle.slice(0, 80)}..."`
  );

  return researchData;
}

// ─── Batch Research ─────────────────────────────────────────────

export async function researchAllQualified(
  batchSize: number = 10
): Promise<number> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const browser = new LinkedInBrowser(config.browser);
  let researchedCount = 0;

  try {
    await browser.launch();
    if (!(await browser.verifyLogin())) {
      throw new Error("Not logged in to LinkedIn");
    }

    const qualified = getProspectsByStatus(db, "qualified", batchSize);
    logger.info(`Researching ${qualified.length} qualified prospects`);

    for (const prospect of qualified) {
      try {
        await researchProspect(prospect.id, browser);
        researchedCount++;
        await humanDelay(
          config.rateLimits.actionDelayMs * 2, // Extra delay for profile visits
          config.rateLimits.jitterPercent
        );
      } catch (err) {
        logger.error(
          `Research failed for ${prospect.fullName}: ${(err as Error).message}`
        );
        updateProspectStatus(db, prospect.id, "error", {
          lastError: (err as Error).message,
        });
      }
    }

    return researchedCount;
  } finally {
    await browser.close();
  }
}

// ─── CLI Entry Point ────────────────────────────────────────────

if (process.argv[1]?.endsWith("researcher/index.ts")) {
  const batchSize = parseInt(process.argv[2] ?? "10", 10);

  researchAllQualified(batchSize)
    .then((count) => {
      console.log(`Researched ${count} prospects.`);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Research failed:", err);
      process.exit(1);
    });
}
