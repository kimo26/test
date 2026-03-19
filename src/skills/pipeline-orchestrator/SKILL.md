# Pipeline Orchestrator

Run the full LinkedIn prospecting pipeline end-to-end, or individual stages.

## Usage

```
run the full prospecting pipeline
run pipeline with query "AI security CISO"
run pipeline but skip discovery
show pipeline status
start continuous pipeline loop every 2 hours
```

## Pipeline Stages

1. **Discover** — Search LinkedIn and qualify prospects
2. **Research** — Deep-research each qualified prospect
3. **Connect** — Send personalized connection requests
4. **Check** — Monitor for accepted connections
5. **Message** — Send personalized first messages
6. **Follow-up** — Send follow-ups to non-responders

## Status Dashboard

Shows:
- Today's activity (searches, connections, messages)
- Remaining daily quotas
- Prospect counts by status
- Total pipeline throughput

## Continuous Mode

Runs the full pipeline on a configurable interval (default: every 60 minutes). Respects all daily limits and automatically pauses when quotas are exhausted.
