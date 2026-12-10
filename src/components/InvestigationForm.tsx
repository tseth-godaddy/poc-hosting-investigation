import { useState } from 'react';
import type { Tool, InvestigationRequest } from '../types';

interface Props {
  onSubmit: (request: InvestigationRequest) => void;
  isLoading: boolean;
}

const TOOLS: { value: Tool; label: string }[] = [
  { value: 'filemanager', label: 'File Manager' },
  { value: 'ftp', label: 'FTP Accounts' },
  { value: 'databases', label: 'MySQL Databases' },
  { value: 'email', label: 'Email Management' },
  { value: 'domain-management', label: 'Domain Management' },
  { value: 'domain-redirects', label: 'Domain Redirects' },
  { value: 'ipblocker', label: 'IP Blocker' },
  { value: 'ssl-management', label: 'SSL/TLS Management' },
];

const TIME_RANGES = [
  { value: '1h', label: 'Last 1 hour' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

export function InvestigationForm({ onSubmit, isLoading }: Props) {
  const [shopperId, setShopperId] = useState('');
  const [tool, setTool] = useState<Tool>('filemanager');
  const [issueDescription, setIssueDescription] = useState('');
  const [timeRange, setTimeRange] = useState('7d');
  const [fullstoryUrl, setFullstoryUrl] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      shopperId: shopperId.trim(),
      tool,
      issueDescription: issueDescription.trim(),
      timeRange,
      fullstoryUrl: fullstoryUrl.trim() || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="investigation-form">
      <div className="form-group">
        <label htmlFor="shopperId">
          Shopper ID <span className="required">*</span>
        </label>
        <input
          id="shopperId"
          type="text"
          value={shopperId}
          onChange={(e) => setShopperId(e.target.value)}
          placeholder="123456789"
          required
          disabled={isLoading}
        />
        <span className="hint">Can also be account GUID or cPanel account name</span>
      </div>

      <div className="form-group">
        <label htmlFor="tool">
          Tool/Widget <span className="required">*</span>
        </label>
        <select
          id="tool"
          value={tool}
          onChange={(e) => setTool(e.target.value as Tool)}
          required
          disabled={isLoading}
        >
          {TOOLS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      <div className="form-group">
        <label htmlFor="issueDescription">
          Issue Description <span className="required">*</span>
        </label>
        <textarea
          id="issueDescription"
          value={issueDescription}
          onChange={(e) => setIssueDescription(e.target.value)}
          placeholder="Describe the problem the user is experiencing..."
          rows={4}
          required
          disabled={isLoading}
        />
        <span className="hint">Be specific: error messages, what action failed, etc.</span>
      </div>

      <div className="form-group">
        <label htmlFor="timeRange">Time Range</label>
        <select
          id="timeRange"
          value={timeRange}
          onChange={(e) => setTimeRange(e.target.value)}
          disabled={isLoading}
        >
          {TIME_RANGES.map((tr) => (
            <option key={tr.value} value={tr.value}>
              {tr.label}
            </option>
          ))}
        </select>
      </div>

      <div className="form-group">
        <label htmlFor="fullstoryUrl">FullStory Session URL (Optional)</label>
        <input
          id="fullstoryUrl"
          type="text"
          value={fullstoryUrl}
          onChange={(e) => setFullstoryUrl(e.target.value)}
          placeholder="https://app.fullstory.com/ui/YKBRC/session/..."
          disabled={isLoading}
        />
        <span className="hint">If you already have the replay link, paste it here</span>
      </div>

      <button type="submit" className="btn-primary" disabled={isLoading}>
        {isLoading ? '🔍 Investigating...' : '🔍 Start Investigation'}
      </button>
    </form>
  );
}
