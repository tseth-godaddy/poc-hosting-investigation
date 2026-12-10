import type { InvestigationProgress } from '../types';

interface Props {
  progress: InvestigationProgress;
}

const PHASE_LABELS: Record<InvestigationProgress['phase'], string> = {
  intake: 'Validating inputs',
  fullstory: 'Searching FullStory sessions',
  'bff-logs': 'Querying BFF logs',
  'api-logs': 'Tracing API/Agent logs',
  codebase: 'Reading relevant code',
  complete: 'Investigation complete',
};

export function ProgressBar({ progress }: Props) {
  return (
    <div className="progress-container">
      <div className="progress-header">
        <span className="progress-phase">{PHASE_LABELS[progress.phase]}</span>
        <span className="progress-percentage">{progress.percentage}%</span>
      </div>
      <div className="progress-bar">
        <div
          className="progress-fill"
          style={{ width: `${progress.percentage}%` }}
        />
      </div>
      <div className="progress-message">{progress.message}</div>
    </div>
  );
}
