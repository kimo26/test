/**
 * OpenClaw LinkedIn Prospector — Main Entry Point
 *
 * This module exports all skills and the pipeline orchestrator
 * for use as an OpenClaw skill package or standalone tool.
 */

export { findProspects } from "./skills/prospect-finder/index.js";
export { researchProspect, researchAllQualified } from "./skills/researcher/index.js";
export {
  sendConnections,
  checkAcceptedConnections,
} from "./skills/connection-manager/index.js";
export {
  sendFirstMessages,
  sendFollowUps,
} from "./skills/message-composer/index.js";
export {
  runPipeline,
  runContinuousLoop,
  getPipelineStatus,
} from "./skills/pipeline-orchestrator/index.js";

export { getDb, closeDb } from "./db/index.js";
export { loadConfig } from "./config/index.js";
export type * from "./types/index.js";
