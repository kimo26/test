# OpenClaw LinkedIn Prospector

An automated LinkedIn prospecting pipeline built as an [OpenClaw](https://github.com/openclaw/openclaw) skill package. Finds potential buyers, researches them deeply, sends personalized connection requests, and follows up with tailored messages — all powered by AI.

**Default use case**: Finding buyers for a cybersecurity startup securing AI agents, MCPs, and LLM integrations — but fully configurable for any product/service.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Pipeline Orchestrator                      │
│  Coordinates all stages, respects rate limits, logs events   │
└──────┬──────────┬──────────┬──────────┬──────────┬──────────┘
       │          │          │          │          │
  ┌────▼────┐ ┌──▼───┐ ┌───▼───┐ ┌───▼───┐ ┌───▼────┐
  │Prospect │ │Resear│ │Connect│ │Message│ │Follow  │
  │ Finder  │ │cher  │ │ Mgr   │ │Composer│ │  Up    │
  └────┬────┘ └──┬───┘ └───┬───┘ └───┬───┘ └───┬────┘
       │          │          │          │          │
  ┌────▼──────────▼──────────▼──────────▼──────────▼────┐
  │              LinkedIn Browser (Playwright)            │
  │         Human-like automation with rate limiting       │
  └──────────────────────┬─────────────────────────────────┘
                         │
  ┌──────────────────────▼─────────────────────────────────┐
  │                 Claude AI (Anthropic API)                │
  │    Scoring · Research Synthesis · Message Generation     │
  └────────────────────────────────────────────────────────┘
                         │
  ┌──────────────────────▼─────────────────────────────────┐
  │                   SQLite Database                        │
  │  Prospects · Research · Messages · Stats · Audit Log    │
  └────────────────────────────────────────────────────────┘
```

## Pipeline Stages

| Stage | Skill | What it does |
|-------|-------|-------------|
| 1. **Discover** | `prospect-finder` | Searches LinkedIn People, extracts profiles, AI-scores each on 5 dimensions (title relevance, company fit, industry match, engagement signals, connection proximity) |
| 2. **Research** | `researcher` | Scrapes full LinkedIn profile + activity, researches company, finds web presence, synthesizes pain points & personalized angles via AI |
| 3. **Connect** | `connection-manager` | Generates 300-char personalized connection notes and sends requests |
| 4. **Check** | `connection-manager` | Monitors for accepted connections and transitions prospects |
| 5. **Message** | `message-composer` | Crafts deeply personalized first messages using all research data |
| 6. **Follow-up** | `message-composer` | Sends tasteful follow-ups at 7 and 14 days |

## Quick Start

### Prerequisites

- Node.js 22+
- An Anthropic API key (for Claude AI)
- A LinkedIn account with a session cookie

### 1. Clone & Install

```bash
git clone https://github.com/YOUR_USERNAME/openclaw-linkedin-prospector.git
cd openclaw-linkedin-prospector
npm install
# Install Playwright browsers
npx playwright install chromium
```

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` with your credentials:

```env
# Required
ANTHROPIC_API_KEY=sk-ant-...
LINKEDIN_SESSION_COOKIE=AQEDAx...   # See "Getting Your Session Cookie" below

# Customize your targeting
DEFAULT_SEARCH_QUERY=cybersecurity AI agents CTO CISO VP Engineering
TARGET_INDUSTRIES=Computer & Network Security,Artificial Intelligence
TARGET_TITLES=CTO,CISO,VP Engineering,Head of Security

# Your info (used for message generation)
VALUE_PROPOSITION=We help companies secure their AI agents and MCPs with frictionless, zero-config security.
COMPANY_NAME=YourStartup
YOUR_NAME=Your Name
YOUR_TITLE=Co-Founder & CEO

# Safety settings
AUTO_SEND=false  # Start with drafts, review manually before enabling auto-send
MAX_CONNECTIONS_PER_DAY=15
MAX_MESSAGES_PER_DAY=25
```

### 3. Run

```bash
# Full pipeline (discover → research → connect → message)
npx tsx src/pipeline.ts

# Individual stages
npx tsx src/skills/prospect-finder/index.ts "AI security CISO startup"
npx tsx src/skills/researcher/index.ts 10
npx tsx src/skills/connection-manager/index.ts send
npx tsx src/skills/connection-manager/index.ts check
npx tsx src/skills/message-composer/index.ts first
npx tsx src/skills/message-composer/index.ts followup1

# Continuous loop (runs every 2 hours)
npx tsx src/pipeline.ts loop 120

# Check pipeline status
npx tsx src/pipeline.ts status

# Skip specific stages
npx tsx src/pipeline.ts run --skip=discover,research
```

### 4. Using with OpenClaw

Install as OpenClaw skills:

```bash
# Copy skill directories to your OpenClaw skills folder
cp -r src/skills/* ~/.openclaw/skills/

# Or symlink for development
ln -s $(pwd)/src/skills/* ~/.openclaw/skills/
```

Then talk to your OpenClaw agent naturally:

```
"Find 50 prospects who are CTOs at AI security startups"
"Research the top 10 qualified leads"
"Send connection requests to all researched prospects"
"Show me the pipeline status"
"Run the full prospecting pipeline for AI agent security buyers"
```

## Getting Your LinkedIn Session Cookie

1. Log in to LinkedIn in Chrome
2. Open DevTools (F12) → Application → Cookies → `linkedin.com`
3. Find the cookie named `li_at`
4. Copy its value to `LINKEDIN_SESSION_COOKIE` in your `.env`

**Note**: Session cookies expire periodically. If you get "not logged in" errors, refresh the cookie.

## Qualification Scoring

Each prospect is scored 0-100 across 5 dimensions:

| Dimension | Max Points | What it measures |
|-----------|-----------|-----------------|
| Title Relevance | 25 | How relevant is their title to your ICP? |
| Company Fit | 25 | Does their company need your product? |
| Industry Match | 20 | Is their industry in your target list? |
| Engagement Signals | 15 | Do they post about relevant topics? |
| Connection Proximity | 15 | Are they 1st, 2nd, or 3rd degree? |

Default qualification threshold: **50/100** (configurable via `MIN_QUALIFICATION_SCORE`).

## Message Quality

The message composer uses a sophisticated multi-prompt system:

**First Message** (sent to new connections):
- Opens with something specific about the person
- Bridges to the problem space naturally
- Provides genuine value or insight
- Ends with a soft, open-ended question
- Never pitches in the first message

**Follow-up 1** (7 days later):
- References previous message
- Adds new value
- Short and understanding

**Follow-up 2** (14 days later):
- Very short, gracious
- Makes it easy to say "no"
- Leaves the door open

## Rate Limits & Safety

The system enforces strict rate limits to protect your LinkedIn account:

| Action | Default Daily Limit | LinkedIn Guideline |
|--------|--------------------|--------------------|
| Searches | 30/day | ~30/day |
| Connections | 15/day | <100/week |
| Messages | 25/day | ~50/day |
| Action Delay | 3000ms ±30% | Human-like timing |

Additional safety measures:
- Human-like delays with randomized jitter
- Scrolling behavior mimics real users
- Resource blocking (images, fonts) reduces fingerprint
- `AUTO_SEND=false` by default — review all messages before enabling
- Full audit trail in SQLite database

## Docker

```bash
# One-shot pipeline run
docker compose -f docker/docker-compose.yml up prospector

# Continuous loop
docker compose -f docker/docker-compose.yml up -d prospector-loop

# Check logs
docker logs linkedin-prospector-loop -f
```

## Project Structure

```
├── src/
│   ├── index.ts                          # Main exports
│   ├── pipeline.ts                       # Pipeline entry point
│   ├── config/
│   │   └── index.ts                      # Configuration loader
│   ├── db/
│   │   ├── schema.ts                     # Drizzle ORM schema
│   │   └── index.ts                      # Database operations
│   ├── lib/
│   │   └── linkedin-browser.ts           # Playwright LinkedIn automation
│   ├── types/
│   │   └── index.ts                      # TypeScript types
│   ├── utils/
│   │   ├── llm.ts                        # Anthropic Claude wrapper
│   │   ├── logger.ts                     # Winston logger
│   │   └── rate-limiter.ts               # Rate limiting & delays
│   └── skills/
│       ├── prospect-finder/
│       │   ├── SKILL.md                  # OpenClaw skill definition
│       │   └── index.ts                  # Search & qualify prospects
│       ├── researcher/
│       │   ├── SKILL.md
│       │   └── index.ts                  # Deep prospect research
│       ├── connection-manager/
│       │   ├── SKILL.md
│       │   └── index.ts                  # Connection request lifecycle
│       ├── message-composer/
│       │   ├── SKILL.md
│       │   └── index.ts                  # Message generation & sending
│       └── pipeline-orchestrator/
│           ├── SKILL.md
│           └── index.ts                  # Full pipeline coordination
├── docker/
│   ├── Dockerfile
│   └── docker-compose.yml
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

## Customizing for Your Product

The default configuration targets buyers for AI agent security, but you can adapt it for any B2B product:

1. **Update `.env`** with your search query, target industries, titles, and locations
2. **Modify the scoring prompt** in `src/skills/prospect-finder/index.ts` to match your ICP
3. **Update the research synthesis prompt** in `src/skills/researcher/index.ts` to identify relevant pain points
4. **Customize message prompts** in `src/skills/message-composer/index.ts` for your tone and product
5. **Set your value proposition** in `VALUE_PROPOSITION` env var

## Legal & Ethical Considerations

- This tool automates LinkedIn actions. Use responsibly and within LinkedIn's Terms of Service.
- Always provide value in your outreach — don't spam.
- Respect opt-outs immediately.
- Start with `AUTO_SEND=false` and manually review all messages.
- The `MAX_CONNECTIONS_PER_DAY` and `MAX_MESSAGES_PER_DAY` limits are set conservatively. Do not increase them beyond LinkedIn's guidelines.
- You are responsible for compliance with applicable laws (CAN-SPAM, GDPR, etc.).

## License

MIT
