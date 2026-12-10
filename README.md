# Hosting Investigation Dashboard

A web-based tool for investigating user issues across hosting widgets with integrated FullStory replays, BFF/API logs, and codebase analysis.

## Features

- 🔍 **Multi-source Investigation**: Automatically queries FullStory, Kibana BFF logs, hosting-api/agent traces, and relevant code
- 📊 **Rich Results Display**: Timeline visualization, embedded replays, evidence citations
- 🎯 **Root Cause Analysis**: Identifies confirmed vs suspected causes with supporting evidence
- 📋 **Export Options**: Copy for Slack, download JSON, share results
- ⚡ **Real-time Progress**: Live updates as investigation phases complete

## Architecture

```
Frontend (React + Vite)
  ↓ HTTP POST
Backend API (Express + TypeScript)
  ├── FullStory Client → FullStory API
  ├── Kibana Client → ES|QL queries
  └── Investigation Service → Orchestrates all data sources
```

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

**Required:**
- `FULLSTORY_API_KEY`: Your FullStory API key (get from FullStory Settings → Integrations)
- `FULLSTORY_ORG_ID`: Your FullStory organization ID (default: `YKBRC` for GoDaddy)

**Optional (for real log queries):**
- `KIBANA_URL`: Kibana instance URL
- `KIBANA_API_KEY`: Kibana API key with read access to `logs-apm.app.pcx_bff-*`

### 3. Run Development Server

```bash
npm run dev
```

This starts:
- Frontend dev server on [http://localhost:3000](http://localhost:3000)
- Backend API server on [http://localhost:3001](http://localhost:3001)

## Usage

### Basic Investigation

1. Open [http://localhost:3000](http://localhost:3000)
2. Enter:
   - **Shopper ID**: Customer identifier (e.g., `123456789`)
   - **Tool**: Select the widget (File Manager, FTP, Email, etc.)
   - **Issue Description**: What went wrong (e.g., "can't upload files, getting 500 error")
3. Click **Start Investigation**
4. Watch real-time progress through 5 phases:
   - ✅ Intake (validate inputs)
   - 🎥 FullStory (search sessions, extract pain clicks)
   - 📊 BFF Logs (query Kibana for errors)
   - 🔗 API Logs (trace via X-Request-Id)
   - 💻 Codebase (read relevant files)
5. Review results:
   - Executive summary
   - Timeline with all events
   - Root causes (confirmed vs suspected)
   - Suggested fixes
   - Export to Slack/JSON

### With FullStory Session URL

If you already have a FullStory replay link:

1. Paste the URL in **FullStory Session URL** field:
   ```
   https://app.fullstory.com/ui/YKBRC/session/6087248421900288:(...)
   ```
2. Tool will use that specific session instead of searching

## Tool Coverage

Supports all 8 hosting widgets:

| Widget | Tool ID | BFF Routes | Analytics Event ID |
|--------|---------|------------|-------------------|
| File Manager | `filemanager` | `/api/hosting/*/actions/file-manager/*` | `hosting.myh.cpanel.filemanager.*` |
| FTP Accounts | `ftp` | `/api/hosting/*/actions/ftp/*` | `hosting.myh.cpanel.ftp.*` |
| MySQL Databases | `databases` | `/api/hosting/*/actions/mysql/*` | `hosting.myh.cpanel.databases.*` |
| Email Management | `email` | `/api/email/*/actions/*` | `hosting.myh.cpanel.email.*` |
| Domain Management | `domain-management` | `/api/domain/*/actions/*` | `hosting.myh.cpanel.domain-management.*` |
| Domain Redirects | `domain-redirects` | `/api/redirects/*/actions/*` | `hosting.myh.cpanel.redirects.*` |
| IP Blocker | `ipblocker` | `/api/firewall/*/actions/ip-blocker/*` | `hosting.myh.cpanel.ip-blocker.*` |
| SSL/TLS Management | `ssl-management` | `/api/ssl/*/actions/*` | `hosting.myh.cpanel.ssl-management.*` |

## API Endpoints

### `POST /api/investigate`

Starts an investigation. Returns Server-Sent Events (SSE) stream.

**Request:**
```json
{
  "shopperId": "123456789",
  "tool": "filemanager",
  "issueDescription": "can't upload files",
  "timeRange": "7d",
  "fullstoryUrl": "https://app.fullstory.com/ui/YKBRC/session/..." // optional
}
```

**Response Stream:**
```
data: {"type":"progress","progress":{"phase":"intake","message":"...","percentage":0}}

data: {"type":"progress","progress":{"phase":"fullstory","message":"...","percentage":20}}

data: {"type":"result","result":{...}}
```

### `GET /health`

Health check endpoint.

## Development

### Project Structure

```
poc-hosting-investigation/
├── src/                      # React frontend
│   ├── components/           # UI components
│   │   ├── InvestigationForm.tsx
│   │   ├── ProgressBar.tsx
│   │   └── ResultsDisplay.tsx
│   ├── types/                # TypeScript types
│   │   └── index.ts
│   ├── App.tsx               # Main app component
│   ├── App.css               # Styles
│   └── main.tsx              # Entry point
├── server/                   # Express backend
│   ├── lib/                  # Business logic
│   │   ├── fullstory-client.ts
│   │   └── investigation-service.ts
│   └── index.ts              # API server
├── package.json
├── vite.config.ts
└── tsconfig.json
```

### Adding Real Data Sources

#### FullStory API

Replace `MockFullStoryClient` in `server/lib/fullstory-client.ts` with real HTTP calls:

```typescript
async fetchSession(sessionUrl: string): Promise<FullStorySession | null> {
  const parsed = this.parseSessionUrl(sessionUrl);
  if (!parsed) return null;
  
  const response = await fetch(
    `https://api.fullstory.com/sessions/${parsed.sessionId}`,
    {
      headers: {
        'Authorization': `Bearer ${process.env.FULLSTORY_API_KEY}`,
      },
    }
  );
  
  return response.json();
}
```

#### Kibana ES|QL Queries

Implement real queries in `investigation-service.ts`:

```typescript
async queryBFFLogs(request: InvestigationRequest) {
  const query = `
    FROM logs-apm.app.pcx_bff-*
    | WHERE labels.cid == "${request.shopperId}"
      AND url.path LIKE "/api/${getRoutePattern(request.tool)}"
      AND @timestamp >= NOW() - 7 days
    | WHERE http.response.status_code >= 500
    | STATS errors = COUNT(*) BY url.path
    | SORT errors DESC
  `;
  
  const response = await fetch(`${process.env.KIBANA_URL}/_query`, {
    method: 'POST',
    headers: {
      'Authorization': `ApiKey ${process.env.KIBANA_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });
  
  return response.json();
}
```

## Next Steps

### Phase 1: Real FullStory Integration
- [ ] Integrate FullStory MCP server (or direct API)
- [ ] Parse session events for rage/dead/error clicks
- [ ] Extract console errors and network failures

### Phase 2: Kibana Integration
- [ ] Implement ES|QL queries for BFF logs
- [ ] Extract X-Request-Id from error logs
- [ ] Query hosting-api/agent logs by request ID

### Phase 3: Codebase Analysis
- [ ] Read widget controller files
- [ ] Read BFF route handlers
- [ ] Extract error handling patterns

### Phase 4: Live Alerting
- [ ] Add Kibana alert rules per tool
- [ ] Implement FullStory polling Lambda
- [ ] Post alerts to Slack with investigation commands

## Troubleshooting

### "Investigation failed: Network request failed"

Check that the backend server is running on port 3001:
```bash
curl http://localhost:3001/health
```

### No FullStory data

1. Verify `FULLSTORY_API_KEY` in `.env`
2. Check org ID matches your FullStory account
3. Ensure API key has session read permissions

### Mock data showing

By default, the tool uses `MockFullStoryClient` for development. To use real data, update `server/lib/investigation-service.ts`:

```typescript
// Change from:
private fullstory = new MockFullStoryClient();

// To:
private fullstory = new FullStoryClient();
```

## Related

- [Airo feedback tool](../sre-airo-feedback-tool) - Similar investigation pattern for Airo AI Builder
- [E2S monitoring](../pcx-bff-api/.claude/skills/bff-e2s-logging-agent) - Kibana alerting reference
- [FullStory MCP docs](https://confluence.godaddy.com/x/fullstory) - Internal integration guide

## License

Internal GoDaddy tool - not for external distribution
