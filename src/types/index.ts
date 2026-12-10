export type Tool =
  | 'filemanager'
  | 'ftp'
  | 'databases'
  | 'email'
  | 'domain-management'
  | 'domain-redirects'
  | 'ipblocker'
  | 'ssl-management';

export interface InvestigationRequest {
  shopperId: string;
  tool: Tool;
  issueDescription: string;
  timeRange?: string;
  fullstoryUrl?: string;
}

export interface TimelineEvent {
  timestamp: string;
  type: 'fullstory' | 'bff' | 'api' | 'agent' | 'code';
  title: string;
  description: string;
  evidence?: string;
  severity?: 'error' | 'warning' | 'info';
}

export interface Evidence {
  source: 'FullStory' | 'BFF' | 'hosting-api' | 'hosting-agent' | 'Code';
  content: string;
  link?: string;
  timestamp?: string;
}

export interface Cause {
  description: string;
  confidence: 'confirmed' | 'suspected';
  evidence: Evidence[];
}

export interface InvestigationResult {
  summary: string;
  timeline: TimelineEvent[];
  causes: Cause[];
  impact: {
    affectedUsers: number;
    errorCount: number;
  };
  suggestedFixes: string[];
  fullstorySessionUrl?: string;
  kibanaLink?: string;
}

export interface InvestigationProgress {
  phase: 'intake' | 'fullstory' | 'bff-logs' | 'api-logs' | 'codebase' | 'complete';
  message: string;
  percentage: number;
}
