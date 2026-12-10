import { useState } from 'react';
import { InvestigationForm } from './components/InvestigationForm';
import { ProgressBar } from './components/ProgressBar';
import { ResultsDisplay } from './components/ResultsDisplay';
import type { InvestigationRequest, InvestigationProgress, InvestigationResult } from './types';
import './App.css';

export function App() {
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<InvestigationProgress | null>(null);
  const [result, setResult] = useState<InvestigationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (request: InvestigationRequest) => {
    setIsLoading(true);
    setProgress({ phase: 'intake', message: 'Validating shopper ID and tool...', percentage: 0 });
    setResult(null);
    setError(null);

    try {
      const response = await fetch('/api/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });

      if (!response.ok) {
        throw new Error(`Investigation failed: ${response.statusText}`);
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('No response stream');

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = JSON.parse(line.slice(6));

            if (data.type === 'progress') {
              setProgress(data.progress);
            } else if (data.type === 'result') {
              setResult(data.result);
              setIsLoading(false);
            } else if (data.type === 'error') {
              throw new Error(data.message);
            }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
      setIsLoading(false);
      setProgress(null);
    }
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>🔍 Hosting Investigation Dashboard</h1>
        <p className="subtitle">Investigate user issues across hosting widgets with FullStory, logs, and code analysis</p>
      </header>

      <main className="app-main">
        <div className="card">
          <h2>Start Investigation</h2>
          <InvestigationForm onSubmit={handleSubmit} isLoading={isLoading} />
        </div>

        {progress && (
          <div className="card">
            <ProgressBar progress={progress} />
          </div>
        )}

        {error && (
          <div className="card error-card">
            <h2>❌ Error</h2>
            <p>{error}</p>
          </div>
        )}

        {result && (
          <div className="card results-card">
            <ResultsDisplay result={result} />
          </div>
        )}
      </main>

      <footer className="app-footer">
        <p>Hosting Investigation Dashboard v0.1 • POC</p>
      </footer>
    </div>
  );
}
