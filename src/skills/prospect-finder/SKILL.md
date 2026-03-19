# LinkedIn Prospect Finder

Search LinkedIn for potential buyers matching your ideal customer profile and automatically qualify them using AI scoring.

## Configuration

Set these environment variables:
- `DEFAULT_SEARCH_QUERY`: LinkedIn search query (e.g., "cybersecurity AI agents CTO")
- `TARGET_INDUSTRIES`: Comma-separated list of target industries
- `TARGET_TITLES`: Comma-separated list of target job titles
- `TARGET_LOCATIONS`: Comma-separated list of target locations
- `MIN_QUALIFICATION_SCORE`: Minimum score (0-100) to qualify a prospect

## Usage

```
find prospects for "AI security CISO startup"
find 5 pages of prospects matching "cybersecurity VP engineering"
search linkedin for AI agent security buyers
```

## How It Works

1. Searches LinkedIn People search with your query and filters
2. Extracts name, title, company, location from each result
3. Scores each prospect using AI on 5 dimensions (title relevance, company fit, industry match, engagement signals, connection proximity)
4. Prospects scoring above the threshold are marked as "qualified"
5. All data is stored in the local SQLite database

## Safety

- Respects daily search limits (configurable, default 30/day)
- Human-like delays between actions
- Never exceeds LinkedIn rate limits
