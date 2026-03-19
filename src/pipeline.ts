/**
 * Pipeline entry point — convenience wrapper.
 * Usage:
 *   tsx src/pipeline.ts                          # Full pipeline run
 *   tsx src/pipeline.ts loop 60                  # Continuous loop every 60 min
 *   tsx src/pipeline.ts status                   # Show pipeline status
 *   tsx src/pipeline.ts run --skip=discover      # Skip discovery stage
 *   tsx src/pipeline.ts run --query="AI security CTO"
 */
export { runPipeline, runContinuousLoop, getPipelineStatus } from "./skills/pipeline-orchestrator/index.js";

// Re-export for direct invocation — the pipeline-orchestrator/index.ts
// CLI handler checks for this filename too
import "./skills/pipeline-orchestrator/index.js";
