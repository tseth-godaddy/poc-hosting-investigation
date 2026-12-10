/**
 * FullStory MCP Client
 * Based on airo-app-builder/debug-console/src/lib/fullstory-mcp-client.ts
 */

interface FullStorySessionEvent {
  timestamp: string;
  type: string;
  properties: Record<string, unknown>;
}

export interface FullStorySession {
  sessionId: string;
  userId?: string;
  events: FullStorySessionEvent[];
  rageClicks: number;
  deadClicks: number;
  errorClicks: number;
}

export class FullStoryClient {
  private mcpEndpoint = 'https://api.fullstory.com/mcp/fullstory';
  private orgId = 'YKBRC'; // GoDaddy org ID

  /**
   * Parse FullStory session URL to extract org ID and session ID
   */
  parseSessionUrl(url: string): { orgId: string; sessionId: string } | null {
    // Format: https://app.fullstory.com/ui/YKBRC/session/6087248421900288:(...)
    const match = url.match(/\/ui\/([A-Z0-9]+)\/session\/(\d+)/);
    if (!match) return null;

    return {
      orgId: match[1],
      sessionId: match[2],
    };
  }

  /**
   * Fetch session events from FullStory via MCP
   * Note: This is a placeholder - actual MCP integration would use the MCP protocol
   */
  async fetchSession(sessionUrl: string): Promise<FullStorySession | null> {
    const parsed = this.parseSessionUrl(sessionUrl);
    if (!parsed) return null;

    // TODO: Implement actual MCP call when FullStory MCP server is authenticated
    // For now, return mock data
    console.log(`[FullStory] Would fetch session ${parsed.sessionId}`);

    return {
      sessionId: parsed.sessionId,
      userId: 'mock-user-id',
      events: [],
      rageClicks: 0,
      deadClicks: 0,
      errorClicks: 0,
    };
  }

  /**
   * Search for sessions by shopper ID and tool
   */
  async searchSessions(params: {
    shopperId: string;
    tool: string;
    timeRange: string;
  }): Promise<FullStorySession[]> {
    // Build segment query
    const query = this.buildSegmentQuery(params);

    console.log(`[FullStory] Searching sessions with query: ${query}`);

    // TODO: Implement actual MCP segment building and session querying
    // For now, return mock data
    return [];
  }

  /**
   * Build natural language segment query for FullStory
   */
  private buildSegmentQuery(params: {
    shopperId: string;
    tool: string;
    timeRange: string;
  }): string {
    const toolEventId = `hosting.myh.cpanel.${params.tool}.*`;

    return `
      userId:${params.shopperId} AND
      eid:${toolEventId} AND
      timeRange:last-${params.timeRange}
    `.trim();
  }

  /**
   * Extract pain signals from session events
   */
  extractPainSignals(events: FullStorySessionEvent[]): {
    rageClicks: number;
    deadClicks: number;
    errorClicks: number;
  } {
    let rageClicks = 0;
    let deadClicks = 0;
    let errorClicks = 0;

    for (const event of events) {
      if (event.type === 'rage_click') rageClicks++;
      if (event.type === 'dead_click') deadClicks++;
      if (event.type === 'error_click') errorClicks++;
    }

    return { rageClicks, deadClicks, errorClicks };
  }
}

/**
 * Mock FullStory client for development
 * Returns realistic-looking data for testing the UI
 */
export class MockFullStoryClient extends FullStoryClient {
  async fetchSession(sessionUrl: string): Promise<FullStorySession | null> {
    const parsed = this.parseSessionUrl(sessionUrl);
    if (!parsed) return null;

    // Simulate API delay
    await new Promise((resolve) => setTimeout(resolve, 500));

    return {
      sessionId: parsed.sessionId,
      userId: '123456789',
      events: [
        {
          timestamp: new Date(Date.now() - 300000).toISOString(),
          type: 'page_view',
          properties: {
            url: '/tools/filemanager',
            title: 'File Manager',
          },
        },
        {
          timestamp: new Date(Date.now() - 240000).toISOString(),
          type: 'click',
          properties: {
            eid: 'hosting.myh.cpanel.filemanager.upload.click',
            target: 'Upload Button',
          },
        },
        {
          timestamp: new Date(Date.now() - 180000).toISOString(),
          type: 'rage_click',
          properties: {
            eid: 'hosting.myh.cpanel.filemanager.upload.click',
            target: 'Upload Button',
            clickCount: 5,
          },
        },
        {
          timestamp: new Date(Date.now() - 120000).toISOString(),
          type: 'error',
          properties: {
            message: 'Network request failed',
            status: 500,
          },
        },
      ],
      rageClicks: 1,
      deadClicks: 0,
      errorClicks: 1,
    };
  }

  async searchSessions(params: {
    shopperId: string;
    tool: string;
    timeRange: string;
  }): Promise<FullStorySession[]> {
    await new Promise((resolve) => setTimeout(resolve, 1000));

    return [
      {
        sessionId: '6087248421900288',
        userId: params.shopperId,
        events: [],
        rageClicks: 1,
        deadClicks: 0,
        errorClicks: 1,
      },
    ];
  }
}
