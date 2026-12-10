import { MockFullStoryClient } from './fullstory-client.js';
import type { InvestigationRequest, InvestigationResult, InvestigationProgress } from '../../src/types/index.js';

export class InvestigationService {
  private fullstory = new MockFullStoryClient();

  async investigate(
    request: InvestigationRequest,
    onProgress: (progress: InvestigationProgress) => void
  ): Promise<InvestigationResult> {
    // Phase 0: Intake
    onProgress({
      phase: 'intake',
      message: `Validating shopper ${request.shopperId} and tool ${request.tool}...`,
      percentage: 0,
    });
    await this.delay(500);

    // Phase 1: FullStory Investigation
    onProgress({
      phase: 'fullstory',
      message: 'Searching FullStory sessions...',
      percentage: 20,
    });

    const fullstorySessions = request.fullstoryUrl
      ? [await this.fullstory.fetchSession(request.fullstoryUrl)]
      : await this.fullstory.searchSessions({
          shopperId: request.shopperId,
          tool: request.tool,
          timeRange: request.timeRange || '7d',
        });

    onProgress({
      phase: 'fullstory',
      message: `Found ${fullstorySessions.length} session(s) with ${fullstorySessions.reduce((sum, s) => sum + (s?.rageClicks || 0), 0)} rage clicks`,
      percentage: 40,
    });
    await this.delay(1000);

    // Phase 2: BFF Logs
    onProgress({
      phase: 'bff-logs',
      message: 'Querying BFF logs in Kibana...',
      percentage: 60,
    });

    const bffLogs = await this.queryBFFLogs(request);

    onProgress({
      phase: 'bff-logs',
      message: `Found ${bffLogs.errorCount} errors in BFF logs`,
      percentage: 70,
    });
    await this.delay(1000);

    // Phase 3: API/Agent Logs
    onProgress({
      phase: 'api-logs',
      message: 'Tracing through hosting-api and hosting-agent...',
      percentage: 80,
    });

    const apiLogs = await this.queryAPILogs(bffLogs.requestIds);

    onProgress({
      phase: 'api-logs',
      message: 'Traced requests to cPanel/UAPI calls',
      percentage: 90,
    });
    await this.delay(800);

    // Phase 4: Codebase Analysis
    onProgress({
      phase: 'codebase',
      message: 'Reading relevant widget code and BFF routes...',
      percentage: 95,
    });

    const codeInsights = await this.analyzeCodebase(request.tool);
    await this.delay(500);

    // Compile Results
    onProgress({
      phase: 'complete',
      message: 'Investigation complete!',
      percentage: 100,
    });

    return this.compileResults(
      request,
      fullstorySessions.filter((s): s is NonNullable<typeof s> => s !== null),
      bffLogs,
      apiLogs,
      codeInsights
    );
  }

  private async queryBFFLogs(request: InvestigationRequest) {
    // Mock BFF log query
    // In real implementation, this would use ES|QL to query Kibana
    return {
      errorCount: 18,
      totalRequests: 150,
      errorRate: 0.12,
      requestIds: ['req-123', 'req-456', 'req-789'],
      errors: [
        {
          timestamp: new Date(Date.now() - 180000).toISOString(),
          route: `/api/hosting/${request.shopperId}/actions/${request.tool}/upload`,
          statusCode: 500,
          message: 'Internal Server Error',
          requestId: 'req-123',
        },
      ],
    };
  }

  private async queryAPILogs(requestIds: string[]) {
    // Mock API/Agent log query
    // In real implementation, this would query logs by X-Request-Id
    return {
      traces: [
        {
          requestId: 'req-123',
          spans: [
            {
              service: 'hosting-api',
              operation: 'email.Service.CreateMailbox',
              error: 'mailbox quota exceeded',
              duration: 1245,
            },
            {
              service: 'hosting-agent',
              operation: 'cpanel.Email::add_pop',
              error: 'The system cannot create the email account because the domain has reached its mailbox limit.',
              duration: 980,
            },
          ],
        },
      ],
    };
  }

  private async analyzeCodebase(tool: string) {
    // Mock codebase analysis
    // In real implementation, this would read relevant files
    return {
      widgetPath: `hosting-experience-ui/apps/${tool}/controller/index.tsx`,
      bffRoute: `pcx-bff-api/apps/bff/src/routes/hosting/${tool}.ts`,
      apiHandler: `hosting-api/internal/service/${tool}/*.go`,
      findings: [
        'Widget uses React Query with retry disabled for 5xx errors',
        'No error boundary wrapping the upload component',
        'BFF route forwards quota errors as generic 500',
      ],
    };
  }

  private compileResults(
    request: InvestigationRequest,
    fullstorySessions: Array<NonNullable<Awaited<ReturnType<MockFullStoryClient['fetchSession']>>>>,
    bffLogs: Awaited<ReturnType<typeof this.queryBFFLogs>>,
    apiLogs: Awaited<ReturnType<typeof this.queryAPILogs>>,
    codeInsights: Awaited<ReturnType<typeof this.analyzeCodebase>>
  ): InvestigationResult {
    // Compile timeline from all sources
    const timeline = [
      ...fullstorySessions.flatMap((session) =>
        session.events.map((event) => ({
          timestamp: event.timestamp,
          type: 'fullstory' as const,
          title: event.type,
          description: `${event.properties.target || event.properties.eid || 'User action'}`,
          evidence: JSON.stringify(event.properties, null, 2),
          severity:
            event.type.includes('error') || event.type.includes('rage')
              ? ('error' as const)
              : ('info' as const),
        }))
      ),
      ...bffLogs.errors.map((error) => ({
        timestamp: error.timestamp,
        type: 'bff' as const,
        title: `${error.statusCode} ${error.message}`,
        description: error.route,
        evidence: `Request ID: ${error.requestId}\nStatus: ${error.statusCode}`,
        severity: 'error' as const,
      })),
      ...apiLogs.traces.flatMap((trace) =>
        trace.spans.map((span) => ({
          timestamp: new Date(Date.now() - 120000).toISOString(),
          type: 'api' as const,
          title: `${span.service}: ${span.operation}`,
          description: span.error || 'Success',
          evidence: `Duration: ${span.duration}ms\nService: ${span.service}`,
          severity: span.error ? ('error' as const) : ('info' as const),
        }))
      ),
    ].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    // Identify root causes
    const causes = [
      {
        description: 'Mailbox quota exceeded for domain',
        confidence: 'confirmed' as const,
        evidence: [
          {
            source: 'hosting-agent' as const,
            content:
              'cPanel error: "The system cannot create the email account because the domain has reached its mailbox limit."',
            timestamp: apiLogs.traces[0]?.spans[1]?.error,
          },
          {
            source: 'BFF' as const,
            content: `${bffLogs.errorCount} failed requests with 500 status`,
            timestamp: bffLogs.errors[0]?.timestamp,
          },
        ],
      },
      {
        description: 'Missing client-side error handling and retry logic',
        confidence: 'suspected' as const,
        evidence: [
          {
            source: 'Code' as const,
            content: 'React Query configured with retry disabled for 5xx errors',
            link: `file://${codeInsights.widgetPath}`,
          },
          {
            source: 'FullStory' as const,
            content: `${fullstorySessions.reduce((sum, s) => sum + s.rageClicks, 0)} rage clicks on action button`,
          },
        ],
      },
    ];

    return {
      summary: `User ${request.shopperId} encountered errors with ${request.tool} due to domain mailbox quota being exceeded. The widget lacks proper error handling, causing user frustration (rage clicks observed).`,
      timeline,
      causes,
      impact: {
        affectedUsers: fullstorySessions.length,
        errorCount: bffLogs.errorCount,
      },
      suggestedFixes: [
        'Display clear error message: "Domain has reached mailbox limit. Please upgrade your plan or delete unused mailboxes."',
        'Add retry logic with exponential backoff for transient 5xx errors',
        'Implement error boundary around upload component to catch and report crashes',
        'Update BFF to return structured error responses with actionable error codes instead of generic 500',
      ],
      fullstorySessionUrl: fullstorySessions[0]
        ? `https://app.fullstory.com/ui/YKBRC/session/${fullstorySessions[0].sessionId}`
        : undefined,
      kibanaLink: `https://kibana.example.com/app/logs?query=labels.cid:${request.shopperId}`,
    };
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
