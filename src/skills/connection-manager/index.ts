/**
 * Connection Manager Skill
 *
 * Handles LinkedIn connection lifecycle:
 * 1. Sends connection requests with personalized notes to researched prospects
 * 2. Monitors for accepted connections
 * 3. Transitions prospects to "connected" status for messaging
 *
 * Pipeline stage: 3 (Researched → Connection Sent → Connected)
 */

import { nanoid } from "nanoid";
import { LinkedInBrowser } from "../../lib/linkedin-browser.js";
import {
  getDb,
  getProspectsByStatus,
  getResearchForProspect,
  updateProspectStatus,
  saveMessage,
  logPipelineEvent,
  getProspectByUrl,
} from "../../db/index.js";
import { loadConfig } from "../../config/index.js";
import { llmComplete } from "../../utils/llm.js";
import { logger } from "../../utils/logger.js";
import {
  canSendConnection,
  recordConnection,
  humanDelay,
  getRemainingQuota,
} from "../../utils/rate-limiter.js";
import type { PipelineConfig } from "../../types/index.js";

// ─── Connection Note Generation ─────────────────────────────────

const CONNECTION_NOTE_PROMPT = `You are writing a LinkedIn connection request note. It MUST be under 300 characters (this is a hard LinkedIn limit).

Rules:
- Be warm, genuine, and specific to the person
- Reference something specific about them (their work, a post, their company)
- Do NOT pitch or sell anything
- Do NOT mention your product
- Keep it conversational and human
- No buzzwords, no "synergy", no "leverage"
- Make them want to connect out of genuine interest

Examples of good notes:
- "Hi Sarah, loved your recent post about securing LLM pipelines. Working on similar challenges — would love to connect and exchange ideas."
- "Hey Mike — noticed we're both in the AI security space. Your work at [Company] on agent frameworks caught my eye. Let's connect!"

IMPORTANT: Response must be UNDER 300 characters. Just the note text, nothing else.`;

async function generateConnectionNote(
  prospect: {
    fullName: string;
    firstName: string;
    title: string | null;
    company: string | null;
    headline: string | null;
  },
  research: {
    personalizedAngle: string | null;
    talkingPoints: string[];
    linkedinActivity: string;
  },
  config: PipelineConfig
): Promise<string> {
  const prompt = `${CONNECTION_NOTE_PROMPT}

Prospect:
- Name: ${prospect.firstName} (${prospect.fullName})
- Title: ${prospect.title ?? "N/A"}
- Company: ${prospect.company ?? "N/A"}
- Headline: ${prospect.headline ?? "N/A"}

Research:
- Personalized angle: ${research.personalizedAngle ?? "N/A"}
- Talking points: ${research.talkingPoints.slice(0, 3).join("; ")}
- Recent activity: ${research.linkedinActivity.slice(0, 200)}

Your info:
- Name: ${config.outreach.senderName}
- Title: ${config.outreach.senderTitle}

Write the connection note (UNDER 300 characters):`;

  let note = await llmComplete(prompt, {
    temperature: 0.8,
    maxTokens: 200,
  });

  // Strip quotes if the LLM wrapped it
  note = note.replace(/^["']|["']$/g, "").trim();

  // Hard enforce 300 char limit
  if (note.length > 300) {
    note = note.slice(0, 297) + "...";
  }

  return note;
}

// ─── Send Connections ───────────────────────────────────────────

export async function sendConnections(
  batchSize: number = 10
): Promise<{ sent: number; skipped: number }> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const browser = new LinkedInBrowser(config.browser);
  let sent = 0;
  let skipped = 0;

  try {
    await browser.launch();
    if (!(await browser.verifyLogin())) {
      throw new Error("Not logged in to LinkedIn");
    }

    const researched = getProspectsByStatus(db, "researched", batchSize);
    logger.info(
      `Processing ${researched.length} researched prospects for connections`
    );

    const quota = getRemainingQuota(config.rateLimits);
    logger.info(`Connection quota remaining today: ${quota.connections}`);

    for (const prospect of researched) {
      if (!canSendConnection(config.rateLimits)) {
        logger.warn("Daily connection limit reached. Stopping.");
        break;
      }

      try {
        // Get research data
        const research = getResearchForProspect(db, prospect.id);
        if (!research) {
          logger.warn(
            `No research found for ${prospect.fullName} — skipping`
          );
          skipped++;
          continue;
        }

        // Generate personalized connection note
        const note = await generateConnectionNote(
          {
            fullName: prospect.fullName,
            firstName: prospect.firstName,
            title: prospect.title,
            company: prospect.company,
            headline: prospect.headline,
          },
          {
            personalizedAngle: research.personalizedAngle,
            talkingPoints: JSON.parse(
              (research.talkingPoints as string) ?? "[]"
            ),
            linkedinActivity: (research.linkedinActivity as string) ?? "",
          },
          config
        );

        logger.info(
          `Connection note for ${prospect.fullName} (${note.length} chars): "${note}"`
        );

        // Save the connection note as a message
        saveMessage(db, {
          id: nanoid(),
          prospectId: prospect.id,
          type: "connection_note",
          subject: null,
          body: note,
          generatedAt: new Date().toISOString(),
          sentAt: null,
          status: config.outreach.autoSend ? "sent" : "draft",
          llmModel: "claude-sonnet-4-6",
          promptVersion: "v1",
        });

        if (!config.outreach.autoSend) {
          logger.info(
            `Auto-send disabled. Connection note saved as draft for ${prospect.fullName}`
          );
          skipped++;
          continue;
        }

        // Send the connection request
        const success = await browser.sendConnectionRequest(
          prospect.linkedinUrl,
          note
        );

        if (success) {
          recordConnection();
          updateProspectStatus(db, prospect.id, "connection_sent", {
            connectionSentAt: new Date().toISOString(),
          });
          logPipelineEvent(db, {
            type: "connection_sent",
            prospectId: prospect.id,
            data: { noteLength: note.length },
            timestamp: new Date().toISOString(),
          });
          sent++;
          logger.info(`✓ Connection sent to ${prospect.fullName}`);
        } else {
          skipped++;
          logger.warn(`✗ Could not send connection to ${prospect.fullName}`);
          updateProspectStatus(db, prospect.id, "error", {
            lastError: "Connection button not found or already connected",
          });
        }

        await humanDelay(
          config.rateLimits.actionDelayMs,
          config.rateLimits.jitterPercent
        );
      } catch (err) {
        logger.error(
          `Connection failed for ${prospect.fullName}: ${(err as Error).message}`
        );
        updateProspectStatus(db, prospect.id, "error", {
          lastError: (err as Error).message,
        });
        skipped++;
      }
    }

    return { sent, skipped };
  } finally {
    await browser.close();
  }
}

// ─── Check Accepted Connections ─────────────────────────────────

export async function checkAcceptedConnections(): Promise<number> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const browser = new LinkedInBrowser(config.browser);
  let acceptedCount = 0;

  try {
    await browser.launch();
    if (!(await browser.verifyLogin())) {
      throw new Error("Not logged in to LinkedIn");
    }

    // Get all prospects with pending connections
    const pending = getProspectsByStatus(db, "connection_sent", 100);
    if (pending.length === 0) {
      logger.info("No pending connections to check.");
      return 0;
    }

    // Get current connections list
    const connectedUrls = await browser.checkNewConnections();
    const connectedUrlSet = new Set(
      connectedUrls.map((u) => u.replace(/\/$/, ""))
    );

    for (const prospect of pending) {
      const normalizedUrl = prospect.linkedinUrl.replace(/\/$/, "");
      if (connectedUrlSet.has(normalizedUrl)) {
        updateProspectStatus(db, prospect.id, "connected", {
          connectedAt: new Date().toISOString(),
        });
        logPipelineEvent(db, {
          type: "connection_accepted",
          prospectId: prospect.id,
          timestamp: new Date().toISOString(),
        });
        acceptedCount++;
        logger.info(`✓ Connection accepted: ${prospect.fullName}`);
      }
    }

    logger.info(
      `Checked ${pending.length} pending connections. ${acceptedCount} accepted.`
    );
    return acceptedCount;
  } finally {
    await browser.close();
  }
}

// ─── CLI Entry Point ────────────────────────────────────────────

if (process.argv[1]?.endsWith("connection-manager/index.ts")) {
  const action = process.argv[2] ?? "send";
  const batchSize = parseInt(process.argv[3] ?? "10", 10);

  if (action === "check") {
    checkAcceptedConnections()
      .then((count) => {
        console.log(`${count} new connections accepted.`);
        process.exit(0);
      })
      .catch((err) => {
        console.error("Check failed:", err);
        process.exit(1);
      });
  } else {
    sendConnections(batchSize)
      .then(({ sent, skipped }) => {
        console.log(`Sent: ${sent}, Skipped: ${skipped}`);
        process.exit(0);
      })
      .catch((err) => {
        console.error("Connection manager failed:", err);
        process.exit(1);
      });
  }
}
