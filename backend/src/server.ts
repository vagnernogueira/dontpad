import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import setupWSConnection, { closeStorage, initializeStorage, storageHealthy } from './sync';
import { listDocumentNames, listDocumentSummaries, listTemplateNames, getDocumentContent, renameDocument, deleteDocument } from './sync';
import { isDocumentLocked, setDocumentPassword, verifyDocumentAccess, verifyDocumentsMasterPassword } from './sync';
import { removeDocumentPassword } from './sync';
import { normalizeDocName } from './sync';
import cors from 'cors';
import { buildDocumentsBackupArchive } from './document-backup';

const app = express();
// Preserve Express 4 semantics for repeated and bracketed document parameters.
app.set('query parser', 'extended');
app.use(cors());
app.use(express.json());
const server = http.createServer(app);

// An HTTP client can disconnect mid-rename. The mutation still owns the database
// until all of its writes (including the follow-up deletes) have settled.
const pendingMutations = new Set<Promise<unknown>>();
const trackMutation = async <T>(operation: Promise<T>) => {
    pendingMutations.add(operation);
    try {
        return await operation;
    } finally {
        pendingMutations.delete(operation);
    }
};

const trimTrailingSlashes = (value: string) => value.replace(/\/+$/g, '');

const normalizeRequestedDocumentId = (value: string) => {
        const normalized = trimTrailingSlashes(normalizeDocName(value).trim());
        return normalized || 'default';
};

const escapeHtml = (value: string) => value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const renderRawDocumentHtml = (body: string) => `<!doctype html><meta charset=utf-8>${body}`;

const renderRawContentPage = (_documentId: string, content: string) => renderRawDocumentHtml(
        `<pre>${escapeHtml(content)}</pre>`
);

const renderRawPasswordPage = () => renderRawDocumentHtml(
        '<p>Este documento esta protegido por senha. Recarregue a URL raw com o parametro password para acessar o conteudo.</p>'
);

const renderRawErrorPage = () => renderRawDocumentHtml(
        '<p>Nao foi possivel carregar o documento.</p>'
);

app.get('/api/health', (req, res) => {
    if (!storageHealthy()) {
        res.status(503).json({ status: 'error' });
        return;
    }
    res.json({ status: 'ok' });
});

app.get('/api/documents', async (req, res) => {
    try {
        const providedPassword = typeof req.headers['x-docs-password'] === 'string' ? req.headers['x-docs-password'] : '';
        const query = req.query;
        const contentContains = typeof query.contentContains === 'string' ? query.contentContains : '';
        const contentMatchesRegex = typeof query.contentMatchesRegex === 'string' ? query.contentMatchesRegex : '';
        if (!verifyDocumentsMasterPassword(providedPassword)) {
            res.status(403).json({ error: 'invalid_password' });
            return;
        }

        const documents = await listDocumentNames();
        const summaries = await listDocumentSummaries({ contentContains, contentMatchesRegex });
        res.json({ documents, summaries });
    } catch (error) {
        if (error instanceof Error && (error.message === 'invalid_content_regex' || error.message === 'content_filter_mode_conflict')) {
            res.status(400).json({ error: error.message });
            return;
        }

        console.error('Failed to list documents', error);
        res.status(500).json({ error: 'failed_to_list_documents' });
    }
});

app.get('/api/document-templates', async (_req, res) => {
    try {
        const templates = await listTemplateNames();
        res.json({ templates });
    } catch (error) {
        console.error('Failed to list document templates', error);
        res.status(500).json({ error: 'failed_to_list_document_templates' });
    }
});

app.get('/api/document-content', async (req, res) => {
    try {
        const providedPassword = typeof req.headers['x-docs-password'] === 'string' ? req.headers['x-docs-password'] : '';
        if (!verifyDocumentsMasterPassword(providedPassword)) {
            res.status(403).json({ error: 'invalid_password' });
            return;
        }

        const query = req.query;
        const documentId = typeof query.documentId === 'string' ? query.documentId : '';
        if (!documentId.trim()) {
            res.status(400).json({ error: 'document_id_required' });
            return;
        }

        const content = await getDocumentContent(documentId);
        res.json({ documentId, content });
    } catch (error) {
        console.error('Failed to load document content', error);
        res.status(500).json({ error: 'failed_to_load_document_content' });
    }
});

app.get('/api/public-document-content', async (req, res) => {
    try {
        const query = req.query;
        const documentId = typeof query.documentId === 'string' ? query.documentId : '';
        if (!documentId.trim()) {
            res.status(400).json({ error: 'document_id_required' });
            return;
        }

        const password = typeof query.password === 'string' ? query.password : '';
        if (isDocumentLocked(documentId) && !verifyDocumentAccess(documentId, password)) {
            res.status(403).json({ error: 'invalid_password' });
            return;
        }

        const content = await getDocumentContent(documentId);
        res.json({ documentId, content });
    } catch (error) {
        console.error('Failed to load public document content', error);
        res.status(500).json({ error: 'failed_to_load_document_content' });
    }
});

app.post('/api/documents/rename', async (req, res) => {
    try {
        const providedPassword = typeof req.headers['x-docs-password'] === 'string' ? req.headers['x-docs-password'] : '';
        if (!verifyDocumentsMasterPassword(providedPassword)) {
            res.status(403).json({ error: 'invalid_password' });
            return;
        }

        const from = typeof req.body?.from === 'string' ? req.body.from : '';
        const to = typeof req.body?.to === 'string' ? req.body.to : '';
        const result = await trackMutation(renameDocument(from, to));

        if (!result.ok) {
            const status = result.error === 'source_document_not_found' ? 404 : 400;
            res.status(status).json({ error: result.error });
            return;
        }

        res.json({ ok: true });
    } catch (error) {
        console.error('Failed to rename document', error);
        res.status(500).json({ error: 'failed_to_rename_document' });
    }
});

app.delete('/api/documents', async (req, res) => {
    try {
        const providedPassword = typeof req.headers['x-docs-password'] === 'string' ? req.headers['x-docs-password'] : '';
        if (!verifyDocumentsMasterPassword(providedPassword)) {
            res.status(403).json({ error: 'invalid_password' });
            return;
        }

        const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId : '';
        const result = await trackMutation(deleteDocument(documentId));
        if (!result.ok) {
            const status = result.error === 'document_not_found' ? 404 : 400;
            res.status(status).json({ error: result.error });
            return;
        }

        res.json({ ok: true });
    } catch (error) {
        console.error('Failed to delete document', error);
        res.status(500).json({ error: 'failed_to_delete_document' });
    }
});

app.get('/api/documents/backup', async (req, res) => {
    try {
        const providedPassword = typeof req.headers['x-docs-password'] === 'string' ? req.headers['x-docs-password'] : '';
        if (!verifyDocumentsMasterPassword(providedPassword)) {
            res.status(403).json({ error: 'invalid_password' });
            return;
        }

        const archive = await buildDocumentsBackupArchive();
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="dontpad-backup.zip"');
        res.send(archive);
    } catch (error) {
        console.error('Failed to build document backup', error);
        res.status(500).json({ error: 'failed_to_build_document_backup' });
    }
});

app.get('/api/document-lock', (req, res) => {
    const query = req.query;
    const documentId = typeof query.documentId === 'string' ? query.documentId : '';
    if (!documentId.trim()) {
        res.status(400).json({ error: 'document_id_required' });
        return;
    }

    res.json({ locked: isDocumentLocked(documentId) });
});

app.post('/api/document-lock', (req, res) => {
    const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!documentId.trim()) {
        res.status(400).json({ error: 'document_id_required' });
        return;
    }

    if (!password.trim()) {
        res.status(400).json({ error: 'password_required' });
        return;
    }

    setDocumentPassword(documentId, password);
    res.json({ locked: true });
});

app.delete('/api/document-lock', (req, res) => {
    const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!documentId.trim()) {
        res.status(400).json({ error: 'document_id_required' });
        return;
    }

    if (!isDocumentLocked(documentId)) {
        res.json({ locked: false });
        return;
    }

    if (!verifyDocumentAccess(documentId, password)) {
        res.status(403).json({ error: 'invalid_password' });
        return;
    }

    removeDocumentPassword(documentId);
    res.json({ locked: false });
});

app.post('/api/document-access', (req, res) => {
    const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!documentId.trim()) {
        res.status(400).json({ error: 'document_id_required' });
        return;
    }

    const allowed = verifyDocumentAccess(documentId, password);
    if (!allowed) {
        res.status(403).json({ error: 'invalid_password' });
        return;
    }

    res.json({ allowed: true });
});

app.get('/api/client-info', (req, res) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip = typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : req.socket.remoteAddress || '';
    res.json({ ip });
});

app.get('/{*documentId}', async (req, res, next) => {
    const query = req.query;
    if (!Object.prototype.hasOwnProperty.call(query, 'raw')) {
        next();
        return;
    }

    try {
        const documentId = normalizeRequestedDocumentId(req.params.documentId?.join('/') ?? '');
        const password = typeof query.password === 'string' ? query.password : '';

        if (isDocumentLocked(documentId) && !verifyDocumentAccess(documentId, password)) {
            res.status(403).type('html').send(renderRawPasswordPage());
            return;
        }

        const content = await getDocumentContent(documentId);
        res
            .status(200)
            .type('html')
            .setHeader('X-Robots-Tag', 'index, follow')
            .send(renderRawContentPage(documentId, content));
    } catch (error) {
        console.error('Failed to render raw document html', error);
        res.status(500).type('html').send(renderRawErrorPage());
    }
});

// Setup WebSocket Server
const wss = new WebSocketServer({ server });
const openingSockets = new Set<Promise<void>>();

wss.on('connection', (conn, req) => {
    conn.on('error', () => conn.terminate());
    const setup = setupWSConnection(conn, req)
        .catch(() => conn.terminate())
        .finally(() => openingSockets.delete(setup));
    openingSockets.add(setup);
});

const shutdown = async () => {
    const httpClosed = new Promise<void>(resolve => server.close(() => resolve()));
    const socketsClosed = new Promise<void>(resolve => wss.close(() => resolve()));

    // Finish binding cold rooms and replaying their queues before closing clients.
    await Promise.all(openingSockets);
    for (const socket of wss.clients) socket.close(1001, 'server shutdown');
    const timeout = setTimeout(() => {
        for (const socket of wss.clients) socket.terminate();
        server.closeAllConnections();
    }, 2000);

    await Promise.all([httpClosed, socketsClosed]);
    clearTimeout(timeout);
    await Promise.allSettled(pendingMutations);
    await closeStorage();
};

if (process.env.NODE_ENV !== 'test') {
    void initializeStorage().then(() => {
        const port = Number(process.env.PORT || 1234);
        server.listen({ port, host: process.env.HOST || undefined }, () => {
            let stopping = false;
            const stop = () => {
                if (stopping) return;
                stopping = true;
                void shutdown().catch(error => {
                    console.error('Failed to shut down cleanly', error);
                    process.exitCode = 1;
                });
            };
            process.on('SIGTERM', stop);
            process.on('SIGINT', stop);
            console.log(`Server listening on port ${port}`);
        });
    }).catch(error => {
        console.error('Failed to initialize storage', error);
        process.exitCode = 1;
    });
}

export { app, server, wss };
