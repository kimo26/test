# Prospect Researcher

Deep-research qualified prospects by scraping their LinkedIn profile, recent activity, and web presence, then synthesizing personalized insights using AI.

## Usage

```
research all qualified prospects
research the next 5 qualified leads
deep research John Smith's profile
```

## How It Works

1. Visits the prospect's full LinkedIn profile and extracts experience, about section, skills
2. Scrapes their recent LinkedIn activity (posts, comments, shares)
3. Researches their company (industry, size, tech stack, funding, recent news)
4. Searches for web presence (Twitter, GitHub, blogs, podcast appearances, conference talks)
5. Uses AI to synthesize:
   - **Pain points**: What security/AI challenges they likely face
   - **Talking points**: Conversation starters based on their activity
   - **Personalized angle**: The single best approach for outreach

## Output

All research is stored in the database and used by downstream skills (Connection Manager, Message Composer) to craft personalized outreach.
