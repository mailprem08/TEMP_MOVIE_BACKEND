const express = require('express');
const cors = require('cors');
const fs = require('node:fs/promises');
const path = require('node:path');
const fileSource = require('./video-source');

const PORT = Number(process.env.PORT || 6969);
const HOST = process.env.HOST || '127.0.0.1';
const FILE = path.join(__dirname, 'sourceMapping.json');

function createApp(mappingFile = FILE) {
    const app = express();
    app.use(express.json());

    // Preserve the original test fixture and API contract.
    // Every video ID and ep value intentionally return the same source.
    app.get('/api/videos/:videoId', cors(), (req, res) => {
        return res.status(200).json({ sources: [fileSource] });
    });

    // No cache: read the JSON file every time. No browser CORS is enabled
    // for this private server-to-server endpoint.
    app.get('/api/source-mapping', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            const mapping = JSON.parse(await fs.readFile(mappingFile, 'utf8'));
            if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
                throw new Error('Expected mapping object');
            }
            return res.json(mapping);
        } catch {
            return res.status(500).json({
                success: false, message: 'Unable to read valid sourceMapping.json'
            });
        }
    });
    app.all('/api/source-mapping', (req, res) => {
        return res.set('Allow', 'GET').status(405).json({
            success: false, message: 'Use GET'
        });
    });
    app.get('/health', (req, res) => res.json({ success: true, service: 'temporary-backend' }));
    app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
    return app;
}

if (require.main === module) {
    const server = createApp().listen(PORT, HOST, () => {
        console.log(`Temporary backend: http://${HOST}:${PORT}`);
    });
    let stopping = false;
    function shutdown() {
        if (stopping) return;
        stopping = true;
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 3000).unref();
    }
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('SIGHUP', shutdown);
}

module.exports = { createApp };
