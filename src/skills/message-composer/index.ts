/**
 * Message Composer Skill
 *
 * Generates and sends highly personalized outreach messages to connected prospects.
 * Uses all research data to craft messages that feel genuinely personal.
 *
 * Pipeline stage: 4 (Connected → Message Sent)
 */

import { nanoid } from "nanoid";
import { LinkedInBrowser } from "../../lib/linkedin-browser.js";
import {
  getDb,
  getProspectsByStatus,
  getResearchForProspect,
  getMessagesForProspect,
  updateProspectStatus,
  saveMessage,
  updateMessageStatus,
  logPipelineEvent,
} from "../../db/index.js";
import { loadConfig } from "../../config/index.js";
import { llmComplete } from "../../utils/llm.js";
import { logger } from "../../utils/logger.js";
import {
  canSendMessage,
  recordMessage,
  humanDelay,
} from "../../utils/rate-limiter.js";
import type { PipelineConfig } from "../../types/index.js";

// ─── Message Generation Prompts ──────────────────────────────────

const FIRST_MESSAGE_SYSTEM = `You are a world-class sales copywriter specializing in warm, personalized LinkedIn outreach for B2B SaaS startups.

Your messages MUST:
1. Open with something SPECIFIC about the person (a post they wrote, their career move, a company achievement) — never generic
2. Be conversational and human — write like a real person, not a marketer
3. Provide genuine value or insight before asking for anything
4. Keep the CTA soft — ask a question or suggest a quick chat, never hard-sell
5. Be under 1500 characters (LinkedIn best practice for response rates)
6. Use line breaks for readability — no walls of text
7. Sound like a peer having a conversation, not a vendor pitching

Your messages MUST NOT:
- Use phrases like "I hope this message finds you well", "I came across your profile", "synergy", "leverage", "circle back"
- Pitch the product in the first message — focus on the problem and genuine curiosity
- Use bullet points or formal formatting
- Sound templated or mass-produced
- Use exclamation marks excessively
- Include links in the first message

Message structure:
1. Personal hook (reference something specific about them)
2. Bridge (connect their world to the problem space)
3. Value insight (share something useful or thought-provoking)
4. Soft CTA (open-ended question or gentle suggestion)`;

const FOLLOW_UP_1_SYSTEM = `You are writing a follow-up LinkedIn message (sent 5-7 days after the first message with no reply).

Rules:
- Reference your previous message briefly
- Add NEW value — share an insight, article idea, or relevant observation
- Keep it short (under 500 characters)
- Don't be pushy or guilt-trippy
- Sound understanding ("I know you're busy")
- End with an even softer CTA`;

const FOLLOW_UP_2_SYSTEM = `You are writing a final follow-up LinkedIn message (sent 10-14 days after the first follow-up with no reply).

Rules:
- Keep it very short (under 300 characters)
- Be gracious and respect their time
- Offer one last piece of value
- Make it easy to say "no" — this actually increases response rates
- Leave the door open
- This is the LAST message — no more after this`;

// ─── Message Generation ─────────────────────────────────────────

async function generateFirstMessage(
  prospect: {
    fullName: string;
    firstName: string;
    title: string | null;
    company: string | null;
    headline: string | null;
  },
  research: {
    linkedinSummary: string | null;
    linkedinActivity: string;
    companyInfo: string | null;
    painPoints: string[];
    talkingPoints: string[];
    personalizedAngle: string | null;
    webPresence: string;
  },
  config: PipelineConfig
): Promise<string> {
  const prompt = `Write a personalized first LinkedIn message.

## About the Prospect
- Name: ${prospect.firstName} (${prospect.fullName})
- Title: ${prospect.title ?? "N/A"}
- Company: ${prospect.company ?? "N/A"}
- Headline: ${prospect.headline ?? "N/A"}

## LinkedIn Profile Summary
${research.linkedinSummary ?? "No profile summary available."}

## Their Recent Activity
${research.linkedinActivity || "No recent activity found."}

## Company Info
${research.companyInfo ?? "No company data available."}

## Research-Based Insights
- Pain points: ${research.painPoints.join("; ")}
- Talking points: ${research.talkingPoints.join("; ")}
- Best personalized angle: ${research.personalizedAngle ?? "N/A"}

## Their Web Presence
${research.webPresence || "No additional web presence found."}

## About You (the sender)
- Name: ${config.outreach.senderName}
- Title: ${config.outreach.senderTitle}
- Company: ${config.outreach.companyName}
- What you do: ${config.outreach.valueProp}
- Tone: ${config.outreach.tone}

Write the message (UNDER ${config.outreach.maxMessageLength} characters). Just the message text — no subject line, no labels.`;

  return await llmComplete(prompt, {
    system: FIRST_MESSAGE_SYSTEM,
    model: "claude-sonnet-4-6",
    temperature: 0.85,
    maxTokens: 1024,
  });
}

async function generateFollowUp(
  type: "follow_up_1" | "follow_up_2",
  prospect: { firstName: string; company: string | null },
  previousMessages: string[],
  research: { painPoints: string[]; personalizedAngle: string | null },
  config: PipelineConfig
): Promise<string> {
  const system =
    type === "follow_up_1" ? FOLLOW_UP_1_SYSTEM : FOLLOW_UP_2_SYSTEM;
  const maxLen = type === "follow_up_1" ? 500 : 300;

  const prompt = `Write a ${type === "follow_up_1" ? "first" : "final"} follow-up message to ${prospect.firstName}${prospect.company ? ` at ${prospect.company}` : ""}.

Previous messages sent:
${previousMessages.map((m, i) => `--- Message ${i + 1} ---\n${m}`).join("\n\n")}

Research insights:
- Pain points: ${research.painPoints.slice(0, 3).join("; ")}
- Angle: ${research.personalizedAngle ?? "N/A"}

Your info:
- Name: ${config.outreach.senderName}
- Company: ${config.outreach.companyName}

Write the follow-up (UNDER ${maxLen} characters). Just the message text.`;

  return await llmComplete(prompt, {
    system,
    temperature: 0.8,
    maxTokens: 512,
  });
}

// ─── Send Messages ──────────────────────────────────────────────

export async function sendFirstMessages(
  batchSize: number = 10
): Promise<{ sent: number; drafted: number }> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const browser = new LinkedInBrowser(config.browser);
  let sent = 0;
  let drafted = 0;

  try {
    await browser.launch();
    if (!(await browser.verifyLogin())) {
      throw new Error("Not logged in to LinkedIn");
    }

    const connected = getProspectsByStatus(db, "connected", batchSize);
    logger.info(
      `Composing messages for ${connected.length} connected prospects`
    );

    for (const prospect of connected) {
      if (!canSendMessage(config.rateLimits)) {
        logger.warn("Daily message limit reached. Stopping.");
        break;
      }

      try {
        // Check if we already sent a first message
        const existingMessages = getMessagesForProspect(db, prospect.id);
        if (existingMessages.some((m) => m.type === "first_message")) {
          logger.debug(
            `First message already sent to ${prospect.fullName} — skipping`
          );
          continue;
        }

        // Get research
        const research = getResearchForProspect(db, prospect.id);
        if (!research) {
          logger.warn(
            `No research for ${prospect.fullName} — skipping message`
          );
          continue;
        }

        // Generate message
        let messageBody = await generateFirstMessage(
          {
            fullName: prospect.fullName,
            firstName: prospect.firstName,
            title: prospect.title,
            company: prospect.company,
            headline: prospect.headline,
          },
          {
            linkedinSummary: research.linkedinSummary,
            linkedinActivity: research.linkedinActivity as string,
            companyInfo: research.companyInfo as string | null,
            painPoints: JSON.parse(
              (research.painPoints as string) ?? "[]"
            ),
            talkingPoints: JSON.parse(
              (research.talkingPoints as string) ?? "[]"
            ),
            personalizedAngle: research.personalizedAngle,
            webPresence: research.webPresence as string,
          },
          config
        );

        // Clean up LLM output
        messageBody = messageBody.replace(/^["']|["']$/g, "").trim();

        logger.info(
          `Message for ${prospect.fullName} (${messageBody.length} chars):\n${messageBody.slice(0, 200)}...`
        );

        // Save message
        const messageId = nanoid();
        saveMessage(db, {
          id: messageId,
          prospectId: prospect.id,
          type: "first_message",
          subject: null,
          body: messageBody,
          generatedAt: new Date().toISOString(),
          sentAt: null,
          status: config.outreach.autoSend ? "approved" : "draft",
          llmModel: "claude-sonnet-4-6",
          promptVersion: "v1",
        });

        if (!config.outreach.autoSend) {
          logger.info(
            `Auto-send disabled. Message saved as draft for ${prospect.fullName}`
          );
          drafted++;
          continue;
        }

        // Send the message
        const success = await browser.sendMessage(
          prospect.linkedinUrl,
          messageBody
        );

        if (success) {
          recordMessage();
          updateMessageStatus(
            db,
            messageId,
            "sent",
            new Date().toISOString()
          );
          updateProspectStatus(db, prospect.id, "message_sent", {
            messageSentAt: new Date().toISOString(),
          });
          logPipelineEvent(db, {
            type: "message_sent",
            prospectId: prospect.id,
            data: {
              messageType: "first_message",
              messageLength: messageBody.length,
            },
            timestamp: new Date().toISOString(),
          });
          sent++;
          logger.info(`✓ Message sent to ${prospect.fullName}`);
        } else {
          logger.warn(`✗ Could not send message to ${prospect.fullName}`);
          updateMessageStatus(db, messageId, "failed");
        }

        await humanDelay(
          config.rateLimits.actionDelayMs,
          config.rateLimits.jitterPercent
        );
      } catch (err) {
        logger.error(
          `Message failed for ${prospect.fullName}: ${(err as Error).message}`
        );
      }
    }

    return { sent, drafted };
  } finally {
    await browser.close();
  }
}

// ─── Follow-Up Messages ─────────────────────────────────────────

export async function sendFollowUps(
  type: "follow_up_1" | "follow_up_2",
  daysSinceLastMessage: number
): Promise<{ sent: number; drafted: number }> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const browser = new LinkedInBrowser(config.browser);
  let sent = 0;
  let drafted = 0;

  try {
    await browser.launch();
    if (!(await browser.verifyLogin())) {
      throw new Error("Not logged in to LinkedIn");
    }

    // Get prospects who have been messaged but haven't replied
    const messaged = getProspectsByStatus(db, "message_sent", 50);
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysSinceLastMessage);

    for (const prospect of messaged) {
      if (!canSendMessage(config.rateLimits)) break;

      const messages = getMessagesForProspect(db, prospect.id);

      // Check if this follow-up type was already sent
      if (messages.some((m) => m.type === type)) continue;

      // Check if enough time has passed since last message
      const lastMessage = messages
        .filter((m) => m.sentAt)
        .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""))
        [0];

      if (!lastMessage?.sentAt) continue;
      if (new Date(lastMessage.sentAt) > cutoffDate) continue;

      const research = getResearchForProspect(db, prospect.id);
      if (!research) continue;

      try {
        const previousBodies = messages
          .filter((m) => m.status === "sent")
          .map((m) => m.body);

        let followUpBody = await generateFollowUp(
          type,
          {
            firstName: prospect.firstName,
            company: prospect.company,
          },
          previousBodies,
          {
            painPoints: JSON.parse(
              (research.painPoints as string) ?? "[]"
            ),
            personalizedAngle: research.personalizedAngle,
          },
          config
        );

        followUpBody = followUpBody.replace(/^["']|["']$/g, "").trim();

        const messageId = nanoid();
        saveMessage(db, {
          id: messageId,
          prospectId: prospect.id,
          type,
          subject: null,
          body: followUpBody,
          generatedAt: new Date().toISOString(),
          sentAt: null,
          status: config.outreach.autoSend ? "approved" : "draft",
          llmModel: "claude-sonnet-4-6",
          promptVersion: "v1",
        });

        if (config.outreach.autoSend) {
          const success = await browser.sendMessage(
            prospect.linkedinUrl,
            followUpBody
          );

          if (success) {
            recordMessage();
            updateMessageStatus(
              db,
              messageId,
              "sent",
              new Date().toISOString()
            );
            sent++;
            logger.info(
              `✓ ${type} sent to ${prospect.fullName}`
            );
          }
        } else {
          drafted++;
        }

        await humanDelay(
          config.rateLimits.actionDelayMs,
          config.rateLimits.jitterPercent
        );
      } catch (err) {
        logger.error(
          `Follow-up failed for ${prospect.fullName}: ${(err as Error).message}`
        );
      }
    }

    return { sent, drafted };
  } finally {
    await browser.close();
  }
}

// ─── CLI Entry Point ────────────────────────────────────────────

if (process.argv[1]?.endsWith("message-composer/index.ts")) {
  const action = process.argv[2] ?? "first";
  const batchSize = parseInt(process.argv[3] ?? "10", 10);

  if (action === "followup1") {
    sendFollowUps("follow_up_1", 7)
      .then(({ sent, drafted }) =>
        console.log(`Follow-up 1: sent=${sent}, drafted=${drafted}`)
      )
      .catch(console.error);
  } else if (action === "followup2") {
    sendFollowUps("follow_up_2", 14)
      .then(({ sent, drafted }) =>
        console.log(`Follow-up 2: sent=${sent}, drafted=${drafted}`)
      )
      .catch(console.error);
  } else {
    sendFirstMessages(batchSize)
      .then(({ sent, drafted }) =>
        console.log(`First messages: sent=${sent}, drafted=${drafted}`)
      )
      .catch(console.error);
  }
}
