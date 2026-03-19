# LinkedIn Connection Manager

Send personalized connection requests and monitor for accepted connections.

## Usage

```
send connections to researched prospects
check for accepted connections
send 5 connection requests
```

## How It Works

### Sending Connections
1. Takes researched prospects and generates a personalized connection note (under 300 chars)
2. The note references something specific about the person — never generic
3. Sends the connection request via LinkedIn with the note
4. Tracks the status in the database

### Checking Accepted Connections
1. Visits your LinkedIn connections page
2. Cross-references with pending connection requests
3. Updates prospects who accepted to "connected" status
4. These prospects are now ready for messaging

## Safety

- Default limit: 15 connections per day (LinkedIn recommends <100/week)
- Human-like delays between requests
- Auto-send can be disabled — notes are saved as drafts for manual review
