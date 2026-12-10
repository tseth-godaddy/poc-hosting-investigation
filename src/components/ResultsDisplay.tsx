import type { InvestigationResult } from '../types';

interface Props {
  result: InvestigationResult;
}

export function ResultsDisplay({ result }: Props) {
  return (
    <div className="results-container">
      <div className="result-section summary-section">
        <h2>📋 Executive Summary</h2>
        <p className="summary-text">{result.summary}</p>

        <div className="impact-badges">
          <span className="badge badge-users">
            👤 {result.impact.affectedUsers} user{result.impact.affectedUsers !== 1 ? 's' : ''} affected
          </span>
          <span className="badge badge-errors">
            ❌ {result.impact.errorCount} error{result.impact.errorCount !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      {result.fullstorySessionUrl && (
        <div className="result-section fullstory-section">
          <h2>🎥 FullStory Replay</h2>
          <a
            href={result.fullstorySessionUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary"
          >
            Open Session Replay →
          </a>
        </div>
      )}

      <div className="result-section timeline-section">
        <h2>⏰ Timeline</h2>
        <div className="timeline">
          {result.timeline.map((event, idx) => (
            <div key={idx} className={`timeline-event severity-${event.severity || 'info'}`}>
              <div className="timeline-marker" />
              <div className="timeline-content">
                <div className="timeline-time">{new Date(event.timestamp).toLocaleString()}</div>
                <div className="timeline-title">
                  <span className="timeline-type">[{event.type.toUpperCase()}]</span>
                  {event.title}
                </div>
                <div className="timeline-description">{event.description}</div>
                {event.evidence && (
                  <details className="timeline-evidence">
                    <summary>View Evidence</summary>
                    <pre>{event.evidence}</pre>
                  </details>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="result-section causes-section">
        <h2>🔍 Root Causes</h2>
        {result.causes.map((cause, idx) => (
          <div key={idx} className="cause-card">
            <div className="cause-header">
              <span className={`confidence-badge confidence-${cause.confidence}`}>
                {cause.confidence === 'confirmed' ? '🔴 Confirmed' : '🟡 Suspected'}
              </span>
              <h3>{cause.description}</h3>
            </div>
            <div className="cause-evidence">
              <strong>Evidence:</strong>
              <ul>
                {cause.evidence.map((ev, evIdx) => (
                  <li key={evIdx}>
                    <span className="evidence-source">[{ev.source}]</span>
                    {ev.content}
                    {ev.link && (
                      <a href={ev.link} target="_blank" rel="noopener noreferrer">
                        View →
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>

      <div className="result-section fixes-section">
        <h2>🛠️ Suggested Fixes</h2>
        <ol className="fixes-list">
          {result.suggestedFixes.map((fix, idx) => (
            <li key={idx}>{fix}</li>
          ))}
        </ol>
      </div>

      {result.kibanaLink && (
        <div className="result-section actions-section">
          <h2>📊 Additional Resources</h2>
          <a
            href={result.kibanaLink}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary"
          >
            View in Kibana →
          </a>
        </div>
      )}

      <div className="result-section export-section">
        <h2>📤 Export</h2>
        <div className="export-buttons">
          <button
            onClick={() => {
              const slackFormat = generateSlackSummary(result);
              navigator.clipboard.writeText(slackFormat);
              alert('Copied to clipboard!');
            }}
            className="btn-secondary"
          >
            📋 Copy for Slack
          </button>
          <button
            onClick={() => {
              const json = JSON.stringify(result, null, 2);
              const blob = new Blob([json], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `investigation-${Date.now()}.json`;
              a.click();
            }}
            className="btn-secondary"
          >
            💾 Download JSON
          </button>
        </div>
      </div>
    </div>
  );
}

function generateSlackSummary(result: InvestigationResult): string {
  let slack = `*Investigation Summary*\n\n`;
  slack += `${result.summary}\n\n`;
  slack += `*Impact:* ${result.impact.affectedUsers} users, ${result.impact.errorCount} errors\n\n`;

  slack += `*Root Causes:*\n`;
  result.causes.forEach((cause) => {
    const emoji = cause.confidence === 'confirmed' ? '🔴' : '🟡';
    slack += `${emoji} ${cause.description}\n`;
    cause.evidence.forEach((ev) => {
      slack += `  > [${ev.source}] ${ev.content}\n`;
    });
  });

  slack += `\n*Suggested Fixes:*\n`;
  result.suggestedFixes.forEach((fix, idx) => {
    slack += `${idx + 1}. ${fix}\n`;
  });

  if (result.fullstorySessionUrl) {
    slack += `\n<${result.fullstorySessionUrl}|View FullStory Replay>`;
  }

  return slack;
}
