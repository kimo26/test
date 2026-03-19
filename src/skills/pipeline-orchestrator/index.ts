/**
 * Pipeline Orchestrator
 *
 * Coordinates all pipeline stages in sequence:
 * 1. Discover prospects (Prospect Finder)
 * 2. Research qualified prospects (Researcher)
 * 3. Send connection requests (Connection Manager)
 * 4. Check for accepted connections (Connection Manager)
 * 5. Send personalized messages (Message Composer)
 * 6. Send follow-ups (Message Composer)
 *
 * Can run as a one-shot pipeline or as a continuous cron-like loop.
 */

import { getDb, getTodayStats, getProspectsByStatus, logPipelineEvent } from "../../db/index.js";
import { loadConfig } from "../../config/index.js";
import { logger } from "../../utils/logger.js";
import { getRemainingQuota } from "../../utils/rate-limiter.js";
import { findProspects } from "../prospect-finder/index.js";
import { researchAllQualified } from "../researcher/index.js";
import { sendConnections, checkAcceptedConnections } from "../connection-manager/index.js";
import { sendFirstMessages, sendFollowUps } from "../message-composer/index.js";
import type { PipelineConfig, PipelineEventHandler } from "../../types/index.js";

interface PipelineResult {
  prospectsFound: number;
  prospectsResearched: number;
  connectionsSent: number;
  connectionsAccepted: number;
  messagesSent: number;
  followUpsSent: number;
  errors: string[];
}

// ─── Single Pipeline Run ────────────────────────────────────────

export async function runPipeline(
  options: {
    searchQuery?: string;
    searchPages?: number;
    researchBatchSize?: number;
    connectionBatchSize?: number;
    messageBatchSize?: number;
    skipStages?: string[];
    onEvent?: PipelineEventHandler;
  } = {}
): Promise<PipelineResult> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const result: PipelineResult = {
    prospectsFound: 0,
    prospectsResearched: 0,
    connectionsSent: 0,
    connectionsAccepted: 0,
    messagesSent: 0,
    followUpsSent: 0,
    errors: [],
  };

  const emit = async (type: string, data?: Record<string, unknown>) => {
    const event = {
      type: type as any,
      data,
      timestamp: new Date().toISOString(),
    };
    logPipelineEvent(db, event);
    await options.onEvent?.(event);
  };

  await emit("pipeline_started", {
    query: options.searchQuery ?? config.search.query,
  });

  const skip = new Set(options.skipStages ?? []);

  // ── Stage 1: Discover ──────────────────────────────────────
  if (!skip.has("discover")) {
    try {
      logger.info("═══ Stage 1: Discovering Prospects ═══");
      const ids = await findProspects(
        options.searchQuery,
        options.searchPages ?? 3
      );
      result.prospectsFound = ids.length;
      logger.info(`Stage 1 complete: ${ids.length} qualified prospects`);
    } catch (err) {
      const msg = `Stage 1 (discover) failed: ${(err as Error).message}`;
      logger.error(msg);
      result.errors.push(msg);
    }
  }

  // ── Stage 2: Research ──────────────────────────────────────
  if (!skip.has("research")) {
    try {
      logger.info("═══ Stage 2: Researching Prospects ═══");
      const count = await researchAllQualified(
        options.researchBatchSize ?? 10
      );
      result.prospectsResearched = count;
      logger.info(`Stage 2 complete: ${count} prospects researched`);
    } catch (err) {
      const msg = `Stage 2 (research) failed: ${(err as Error).message}`;
      logger.error(msg);
      result.errors.push(msg);
    }
  }

  // ── Stage 3: Connect ───────────────────────────────────────
  if (!skip.has("connect")) {
    try {
      logger.info("═══ Stage 3: Sending Connections ═══");
      const { sent, skipped } = await sendConnections(
        options.connectionBatchSize ?? 10
      );
      result.connectionsSent = sent;
      logger.info(`Stage 3 complete: ${sent} sent, ${skipped} skipped`);
    } catch (err) {
      const msg = `Stage 3 (connect) failed: ${(err as Error).message}`;
      logger.error(msg);
      result.errors.push(msg);
    }
  }

  // ── Stage 4: Check Accepted ────────────────────────────────
  if (!skip.has("check")) {
    try {
      logger.info("═══ Stage 4: Checking Accepted Connections ═══");
      const accepted = await checkAcceptedConnections();
      result.connectionsAccepted = accepted;
      logger.info(`Stage 4 complete: ${accepted} new connections`);
    } catch (err) {
      const msg = `Stage 4 (check) failed: ${(err as Error).message}`;
      logger.error(msg);
      result.errors.push(msg);
    }
  }

  // ── Stage 5: Message ───────────────────────────────────────
  if (!skip.has("message")) {
    try {
      logger.info("═══ Stage 5: Sending Messages ═══");
      const { sent, drafted } = await sendFirstMessages(
        options.messageBatchSize ?? 10
      );
      result.messagesSent = sent;
      logger.info(`Stage 5 complete: ${sent} sent, ${drafted} drafted`);
    } catch (err) {
      const msg = `Stage 5 (message) failed: ${(err as Error).message}`;
      logger.error(msg);
      result.errors.push(msg);
    }
  }

  // ── Stage 6: Follow-ups ────────────────────────────────────
  if (!skip.has("followup")) {
    try {
      logger.info("═══ Stage 6: Sending Follow-ups ═══");
      const fu1 = await sendFollowUps("follow_up_1", 7);
      const fu2 = await sendFollowUps("follow_up_2", 14);
      result.followUpsSent = fu1.sent + fu2.sent;
      logger.info(
        `Stage 6 complete: ${fu1.sent + fu2.sent} follow-ups sent`
      );
    } catch (err) {
      const msg = `Stage 6 (followup) failed: ${(err as Error).message}`;
      logger.error(msg);
      result.errors.push(msg);
    }
  }

  await emit("pipeline_completed", { result });

  // Print summary
  logger.info("═══════════════════════════════════════");
  logger.info("Pipeline Run Summary:");
  logger.info(`  Prospects found:      ${result.prospectsFound}`);
  logger.info(`  Prospects researched:  ${result.prospectsResearched}`);
  logger.info(`  Connections sent:      ${result.connectionsSent}`);
  logger.info(`  Connections accepted:  ${result.connectionsAccepted}`);
  logger.info(`  Messages sent:         ${result.messagesSent}`);
  logger.info(`  Follow-ups sent:       ${result.followUpsSent}`);
  logger.info(`  Errors:                ${result.errors.length}`);
  logger.info("═══════════════════════════════════════");

  return result;
}

// ─── Continuous Loop ────────────────────────────────────────────

export async function runContinuousLoop(
  intervalMinutes: number = 60
): Promise<never> {
  logger.info(
    `Starting continuous pipeline loop (every ${intervalMinutes} minutes)`
  );

  while (true) {
    try {
      await runPipeline();
    } catch (err) {
      logger.error(`Pipeline run failed: ${(err as Error).message}`);
    }

    const nextRun = new Date(
      Date.now() + intervalMinutes * 60 * 1000
    ).toLocaleTimeString();
    logger.info(`Next pipeline run at: ${nextRun}`);

    await new Promise((resolve) =>
      setTimeout(resolve, intervalMinutes * 60 * 1000)
    );
  }
}

// ─── Dashboard / Status ─────────────────────────────────────────

export function getPipelineStatus(): Record<string, unknown> {
  const config = loadConfig();
  const db = getDb(process.env.DATABASE_PATH);
  const stats = getTodayStats(db);
  const quota = getRemainingQuota(config.rateLimits);

  const statusCounts: Record<string, number> = {};
  const statuses = [
    "discovered",
    "researched",
    "qualified",
    "disqualified",
    "connection_sent",
    "connected",
    "message_sent",
    "replied",
    "error",
  ];

  for (const status of statuses) {
    const prospects = getProspectsByStatus(db, status as any, 1000);
    statusCounts[status] = prospects.length;
  }

  return {
    todayStats: stats,
    remainingQuota: quota,
    prospectsByStatus: statusCounts,
    totalProspects: Object.values(statusCounts).reduce((a, b) => a + b, 0),
  };
}

// ─── CLI Entry Point ────────────────────────────────────────────

if (
  process.argv[1]?.endsWith("pipeline-orchestrator/index.ts") ||
  process.argv[1]?.endsWith("pipeline.ts")
) {
  const action = process.argv[2] ?? "run";

  if (action === "loop") {
    const interval = parseInt(process.argv[3] ?? "60", 10);
    runContinuousLoop(interval);
  } else if (action === "status") {
    const status = getPipelineStatus();
    console.log(JSON.stringify(status, null, 2));
  } else {
    // Parse options
    const skipStages = process.argv
      .find((a) => a.startsWith("--skip="))
      ?.replace("--skip=", "")
      .split(",");

    const query = process.argv.find((a) => a.startsWith("--query="))
      ?.replace("--query=", "");

    runPipeline({ searchQuery: query, skipStages })
      .then((result) => {
        if (result.errors.length) {
          console.error("Errors:", result.errors);
        }
        process.exit(result.errors.length > 0 ? 1 : 0);
      })
      .catch((err) => {
        console.error("Pipeline failed:", err);
        process.exit(1);
      });
  }
}
