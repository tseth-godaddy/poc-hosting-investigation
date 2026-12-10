# Demo Guide

## 🚀 Quick Start

The dashboard is now running at:
- **Frontend**: [http://localhost:3000](http://localhost:3000)
- **Backend API**: [http://localhost:3001](http://localhost:3001)

## 📋 Test the Investigation Flow

### Example 1: File Manager Upload Issue

1. Open [http://localhost:3000](http://localhost:3000)
2. Fill in the form:
   - **Shopper ID**: `123456789`
   - **Tool**: Select "File Manager"
   - **Issue Description**: `User can't upload files, getting 500 error repeatedly`
   - **Time Range**: Last 7 days
3. Click **🔍 Start Investigation**
4. Watch the progress bar go through all 5 phases
5. Review the results:
   - ✅ **Executive Summary**: Clear description of the problem
   - ⏰ **Timeline**: Events from FullStory, BFF logs, API traces
   - 🔍 **Root Causes**: Confirmed and suspected causes with evidence
   - 🛠️ **Suggested Fixes**: Actionable recommendations

### Example 2: With FullStory Session URL

1. Paste this URL in the **FullStory Session URL** field:
   ```
   https://app.fullstory.com/ui/YKBRC/session/6087248421900288:(5294997125410816!6680135087099457126(4574467361817074347(6412)))
   ```
2. The investigation will use that specific session
3. Results include a direct link to the replay

## 🎯 What to Test

### UI/UX
- [ ] Form validation (try submitting without required fields)
- [ ] Progress bar animation (smooth transitions between phases)
- [ ] Timeline display (events sorted chronologically)
- [ ] Confidence badges (🔴 Confirmed vs 🟡 Suspected)
- [ ] Evidence citations (each claim has supporting data)
- [ ] Export buttons (Copy for Slack, Download JSON)

### Investigation Phases

**Phase 1: Intake (0%)**
- Validates shopper ID format
- Checks tool is in supported list

**Phase 2: FullStory (20-40%)**
- Searches for sessions (or uses provided URL)
- Extracts rage clicks, dead clicks, error clicks
- Builds event timeline

**Phase 3: BFF Logs (60-70%)**
- Queries Kibana for customer errors
- Finds 5xx responses on tool routes
- Extracts X-Request-IDs for tracing

**Phase 4: API/Agent Logs (80-90%)**
- Traces requests through hosting-api
- Finds cPanel/UAPI errors
- Correlates with FullStory timestamps

**Phase 5: Codebase Analysis (95%)**
- Reads widget controller code
- Checks error handling patterns
- Identifies missing retry logic

**Phase 6: Complete (100%)**
- Compiles all findings
- Generates summary with citations
- Returns actionable fixes

## 📤 Export Features

### Copy for Slack
Formats results as Slack markdown:
```
*Investigation Summary*

User 123456789 encountered errors with filemanager...

*Root Causes:*
🔴 Mailbox quota exceeded for domain
  > [hosting-agent] cPanel error: "..."
  > [BFF] 18 failed requests with 500 status

*Suggested Fixes:*
1. Display clear error message...
2. Add retry logic...

<https://app.fullstory.com/ui/YKBRC/session/...|View FullStory Replay>
```

### Download JSON
Full investigation results as structured JSON for:
- Integration with other tools
- Historical analysis
- Automated processing

## 🔧 Current State (POC)

**Working:**
- ✅ Full UI with form, progress, results
- ✅ Mock investigation service (simulates all phases)
- ✅ Timeline visualization
- ✅ Cause analysis with evidence
- ✅ Export functionality
- ✅ Responsive design

**Mock Data:**
- 🟡 FullStory client (returns realistic mock sessions)
- 🟡 BFF log queries (simulated ES|QL results)
- 🟡 API trace queries (mock X-Request-Id correlation)
- 🟡 Codebase analysis (simulated file reads)

## 🚧 Next Steps to Production

### 1. Real FullStory Integration
Replace `MockFullStoryClient` with:
- Direct FullStory API calls (you have API key)
- Or FullStory MCP server integration
- Parse real session events, clicks, errors

### 2. Kibana Integration
Implement real ES|QL queries:
```typescript
FROM logs-apm.app.pcx_bff-*
| WHERE labels.cid == "123456789"
  AND url.path LIKE "/api/hosting/*/actions/file-manager/*"
  AND @timestamp >= NOW() - 7 days
| WHERE http.response.status_code >= 500
```

### 3. X-Request-Id Tracing
Query hosting-api/agent logs:
- Match on X-Request-Id from BFF errors
- Extract cPanel/UAPI call details
- Link error messages back to timeline

### 4. Codebase Analysis
Read actual files:
- Widget controllers from hosting-experience-ui
- BFF routes from pcx-bff-api
- API handlers from hosting-api
- Look for error handling patterns

### 5. Authentication
Add SSO/JWT for production:
- Restrict access to hosting team
- Track who ran which investigations
- Audit log for compliance

## 💡 Ideas for Enhancement

### Short-term
- [ ] Save investigation history (SQLite/JSON files)
- [ ] Compare investigations ("last 3 times this user had issues")
- [ ] Add more tools (qweb-apps, hosting-web-apps)
- [ ] Email results to support team

### Medium-term
- [ ] Live alerts integration (triggered from monitoring, opens dashboard)
- [ ] Bulk investigation (check all users on a tool at once)
- [ ] Trend analysis (which errors are most common this week)
- [ ] Integration with Jira (auto-create tickets)

### Long-term
- [ ] ML suggestions (similar issues, common patterns)
- [ ] Embedded FullStory player (replay right in the dashboard)
- [ ] Multi-repo code search (search across all hosting repos)
- [ ] ChatOps integration (run from Slack: `/investigate 123456789 filemanager`)

## 🤝 Feedback

Try it out and let me know:
1. Is the UI intuitive?
2. Is the information presented useful?
3. What would you add/change?
4. Would your team actually use this?

## 🔗 Architecture Diagram

```
┌─────────────────────────────────────────────────┐
│          Browser (localhost:3000)               │
│  ┌────────────────────────────────────────┐    │
│  │  Investigation Form                    │    │
│  │  - Shopper ID, Tool, Issue             │    │
│  │  - Optional FullStory URL              │    │
│  └────────────────────────────────────────┘    │
│                    │                             │
│                    │ POST /api/investigate       │
│                    ▼                             │
│  ┌────────────────────────────────────────┐    │
│  │  Progress Bar (SSE Stream)             │    │
│  │  - Real-time phase updates             │    │
│  │  - 0% → 100% with messages             │    │
│  └────────────────────────────────────────┘    │
│                    │                             │
│                    │ Results                     │
│                    ▼                             │
│  ┌────────────────────────────────────────┐    │
│  │  Results Display                       │    │
│  │  - Summary, Timeline, Causes           │    │
│  │  - FullStory replay link               │    │
│  │  - Suggested fixes                     │    │
│  │  - Export: Slack / JSON                │    │
│  └────────────────────────────────────────┘    │
└─────────────────────────────────────────────────┘
                     │
                     │ HTTP/SSE
                     ▼
┌─────────────────────────────────────────────────┐
│      Backend API (localhost:3001)               │
│  ┌────────────────────────────────────────┐    │
│  │  Investigation Service                 │    │
│  │  - Orchestrates 5 phases               │    │
│  │  - Sends progress updates              │    │
│  └────────────────────────────────────────┘    │
│         │            │            │             │
│         ▼            ▼            ▼             │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐       │
│  │FullStory │ │ Kibana   │ │ Codebase │       │
│  │ Client   │ │ Client   │ │ Reader   │       │
│  └──────────┘ └──────────┘ └──────────┘       │
└─────────────────────────────────────────────────┘
      │               │               │
      ▼               ▼               ▼
 FullStory API    Kibana ES      Local Files
 (via MCP or    (via API Key)   (Read from disk)
  direct API)
```

## 📸 Screenshots

### Investigation Form
<img width="600" alt="Form" src="https://via.placeholder.com/600x400?text=Investigation+Form" />

### Progress
<img width="600" alt="Progress" src="https://via.placeholder.com/600x150?text=Live+Progress+Bar" />

### Results
<img width="600" alt="Results" src="https://via.placeholder.com/600x800?text=Results+Display" />
