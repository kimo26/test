/**
 * Prospect Finder Skill
 *
 * Searches LinkedIn for potential buyers matching the target criteria,
 * scores them for qualification, and stores them in the database.
 *
 * Pipeline stage: 1 (Discovery → Qualification)
 */

import { nanoid } from "nanoid";
import { LinkedInBrowser } from "../../lib/linkedin-browser.js";
import { getDb, upsertProspect, updateProspectStatus, logPipelineEvent } from "../../db/index.js";
import { loadConfig } from "../../config/index.js";
import { llmJson } from "../../utils/llm.js";
import { logger } from "../../utils/logger.js";
import {
  canSearch,
  recordSearch,
  humanDelay,
} from "../../utils/rate-limiter.js";
import type {
  Prospect,
  ScoreBreakdown,
  PipelineConfig,
  SearchConfig,
} from "../../types/index.js";

// ─── Qualification Scoring ──────────────────────────────────────

const SCORING_PROMPT = `You are a lead qualification expert for a cybersecurity startup that secures AI agents, MCPs, and LLM integrations.

Given a LinkedIn prospect's information, score them on a 0-100 scale across these dimensions:

1. **titleRelevance** (0-25): How relevant is their title to purchasing cybersecurity/AI security solutions?
   - 25: CISO, CTO, VP Security, Head of AI/ML
   - 15-20: VP Engineering, Director of Security, Head of Product
   - 5-10: Software Engineer, Developer, Manager
   - 0-5: Unrelated roles

2. **companyFit** (0-25): How likely is their company to need AI agent security?
   - 25: AI-native company, builds agents/MCPs, series A-C startup
   - 15-20: Tech company using AI, mid-size SaaS
   - 5-10: Traditional tech company, enterprise
   - 0-5: Non-tech, unlikely AI user

3. **industryMatch** (0-20): How well does their industry match?
   - 20: Cybersecurity, AI/ML, Developer Tools
   - 10-15: SaaS, Cloud Infrastructure, FinTech
   - 5-10: Other tech
   - 0-5: Non-tech

4. **engagementSignals** (0-15): Signs they care about AI security topics?
   - 15: Posts about AI security, attends security conferences
   - 10: Posts about AI/LLMs in general
   - 5: Active on LinkedIn
   - 0: No activity data

5. **connectionProximity** (0-15): How close are they in the network?
   - 15: 1st degree connection
   - 10: 2nd degree with mutual connections
   - 5: 2nd degree
   - 0: 3rd degree or further

Respond ONLY with JSON:
{
  "titleRelevance": <number>,
  "companyFit": <number>,
  "industryMatch": <number>,
  "engagementSignals": <number>,
  "connectionProximity": <number>,
  "reasoning": "<brief explanation>"
}`;

async function scoreProspect(
  prospect: {
    fullName: string;
    headline: string | null;
    title: string | null;
    company: string | null;
    industry: string | null;
    location: string | null;
    connectionDegree: number | null;
  },
  config: PipelineConfig
): Promise<{ score: number; breakdown: ScoreBreakdown }> {
  const prompt = `${SCORING_PROMPT}

Prospect:
- Name: ${prospect.fullName}
- Headline: ${prospect.headline ?? "N/A"}
- Title: ${prospect.title ?? "N/A"}
- Company: ${prospect.company ?? "N/A"}
- Industry: ${prospect.industry ?? "N/A"}
- Location: ${prospect.location ?? "N/A"}
- Connection Degree: ${prospect.connectionDegree ?? "Unknown"}

Our target industries: ${config.search.industries.join(", ")}
Our target titles: ${config.search.titles.join(", ")}`;

  const result = await llmJson<ScoreBreakdown & { reasoning: string }>(prompt);

  const breakdown: ScoreBreakdown = {
    titleRelevance: result.titleRelevance,
    companyFit: result.companyFit,
    industryMatch: result.industryMatch,
    engagementSignals: result.engagementSignals,
    connectionProximity: result.connectionProximity,
  };

  const score =
    breakdown.titleRelevance +
    breakdown.companyFit +
    breakdown.industryMatch +
    breakdown.engagementSignals +
    breakdown.connectionProximity;

  return { score, breakdown };
}

// ─── Main Search Function ───────────────────────────────────────

function parseNameAndTitle(
  fullName: string,
  headline: string
): { firstName: string; lastName: string; title: string | null; company: string | null } {
  const nameParts = fullName.split(" ");
  const firstName = nameParts[0] ?? "";
  const lastName = nameParts.slice(1).join(" ") ?? "";

  // Parse "Title at Company" pattern from headline
  const atMatch = headline.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  const title = atMatch?.[1]?.trim() ?? null;
  const company = atMatch?.[2]?.trim() ?? null;

  return { firstName, lastName, title, company };
}

function parseConnectionDegree(text: string): number | null {
  if (text.includes("1st")) return 1;
  if (text.includes("2nd")) return 2;
  if (text.includes("3rd")) return 3;
  return null;
}

export async function findProspects(
  searchQuery?: string,
  maxPages: number = 3
): Promise<string[]> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const browser = new LinkedInBrowser(config.browser);
  const discoveredIds: string[] = [];

  try {
    await browser.launch();

    if (!(await browser.verifyLogin())) {
      throw new Error(
        "Not logged in to LinkedIn. Set LINKEDIN_SESSION_COOKIE in .env"
      );
    }

    const query = searchQuery ?? config.search.query;
    logger.info(`Starting prospect search: "${query}"`);

    for (let page = 1; page <= maxPages; page++) {
      if (!canSearch(config.rateLimits)) {
        logger.warn("Daily search limit reached. Stopping.");
        break;
      }

      const results = await browser.searchPeople(query, { page });
      recordSearch();

      for (const result of results) {
        // Parse the search result
        const { firstName, lastName, title, company } = parseNameAndTitle(
          result.fullName,
          result.headline
        );
        const connectionDegree = parseConnectionDegree(
          result.connectionDegree
        );

        // Check exclusions
        if (
          config.qualification.excludeCompanies.some(
            (c) => company?.toLowerCase().includes(c.toLowerCase())
          )
        ) {
          logger.debug(`Excluded company: ${company}`);
          continue;
        }

        // Upsert prospect
        const id = upsertProspect(db, {
          linkedinUrl: result.linkedinUrl,
          linkedinId: null,
          firstName,
          lastName,
          fullName: result.fullName,
          headline: result.headline,
          title,
          company,
          companyUrl: null,
          companySize: null,
          industry: null,
          location: result.location,
          profileImageUrl: result.profileImageUrl,
          connectionDegree,
          mutualConnections: null,
          score: null,
          scoreBreakdown: null,
          tags: [],
          researchedAt: null,
          connectionSentAt: null,
          connectedAt: null,
          messageSentAt: null,
          repliedAt: null,
          lastError: null,
        });

        // Score the prospect
        try {
          const { score, breakdown } = await scoreProspect(
            {
              fullName: result.fullName,
              headline: result.headline,
              title,
              company,
              industry: null,
              location: result.location,
              connectionDegree,
            },
            config
          );

          const status =
            score >= config.qualification.minScore
              ? "qualified"
              : "disqualified";

          updateProspectStatus(db, id, status, {
            score,
            scoreBreakdown: JSON.stringify(breakdown),
          });

          logPipelineEvent(db, {
            type:
              status === "qualified"
                ? "prospect_qualified"
                : "prospect_disqualified",
            prospectId: id,
            data: { score, breakdown },
            timestamp: new Date().toISOString(),
          });

          if (status === "qualified") {
            discoveredIds.push(id);
            logger.info(
              `✓ Qualified: ${result.fullName} (score: ${score}) — ${title} at ${company}`
            );
          } else {
            logger.debug(
              `✗ Disqualified: ${result.fullName} (score: ${score})`
            );
          }
        } catch (err) {
          logger.error(
            `Scoring failed for ${result.fullName}: ${(err as Error).message}`
          );
          updateProspectStatus(db, id, "discovered", {
            lastError: (err as Error).message,
          });
        }

        await humanDelay(500, 20); // Small delay between LLM calls
      }

      await humanDelay(config.rateLimits.actionDelayMs, config.rateLimits.jitterPercent);
    }

    logger.info(
      `Discovery complete. ${discoveredIds.length} qualified prospects found.`
    );
    return discoveredIds;
  } finally {
    await browser.close();
  }
}

// ─── CLI Entry Point ────────────────────────────────────────────

if (process.argv[1]?.endsWith("prospect-finder/index.ts")) {
  const query = process.argv[2];
  const pages = parseInt(process.argv[3] ?? "3", 10);

  findProspects(query, pages)
    .then((ids) => {
      console.log(`Found ${ids.length} qualified prospects.`);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Prospect finder failed:", err);
      process.exit(1);
    });
}
