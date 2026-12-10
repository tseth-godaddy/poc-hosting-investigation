import express from 'express';
import cors from 'cors';
import { InvestigationService } from './lib/investigation-service.js';
import type { InvestigationRequest } from '../src/types/index.js';

const app = express();
const port = 3001;

app.use(cors());
app.use(express.json());

const investigationService = new InvestigationService();

app.post('/api/investigate', async (req, res) => {
  try {
    const request: InvestigationRequest = req.body;

    // Validate request
    if (!request.shopperId || !request.tool || !request.issueDescription) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Set up Server-Sent Events
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendProgress = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
      // Run investigation with progress updates
      const result = await investigationService.investigate(request, (progress) => {
        sendProgress({ type: 'progress', progress });
      });

      // Send final result
      sendProgress({ type: 'result', result });
      res.end();
    } catch (error) {
      console.error('Investigation error:', error);
      sendProgress({
        type: 'error',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
      res.end();
    }
  } catch (error) {
    console.error('Request error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.listen(port, () => {
  console.log(`🚀 Investigation API server running on http://localhost:${port}`);
  console.log(`📊 Health check: http://localhost:${port}/health`);
});
