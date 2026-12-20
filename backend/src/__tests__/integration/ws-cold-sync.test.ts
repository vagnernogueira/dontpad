import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import setupWSConnection, {
    __clearTestPersistence, __resetTestState, __setTestPersistence, __setTestStoragePaths
} from '../../sync';

it('includes stored text in the first sync for both clients opening a cold document', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dontpad-cold-'));
    __resetTestState();
    __setTestStoragePaths({ lockFilePath: join(dir, 'locks.json'), metadataFilePath: join(dir, 'meta.json') });
    const stored = new Y.Doc();
    stored.getText('codemirror').insert(0, 'previous');
    const getYDoc = vi.fn(async () => {
        // Simulate slow I/O while both clients send their sync requests.
        await delay(150);
        return stored;
    });
    __setTestPersistence({ getYDoc, storeUpdate: vi.fn() } as unknown as Parameters<typeof __setTestPersistence>[0]);
    const server = createServer();
    const wss = new WebSocketServer({ server });
    wss.on('connection', (socket, req) => void setupWSConnection(socket, req));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test address');
    const clients = [new Y.Doc(), new Y.Doc()].map(doc => new WebsocketProvider(
        `ws://127.0.0.1:${address.port}/api`, 'cold', doc,
        { WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket, disableBc: true }
    ));
    try {
        const firstSync = await Promise.all(clients.map(provider => new Promise<string>(resolve => {
            provider.on('sync', (synced: boolean) => {
                if (synced) resolve(provider.doc.getText('codemirror').toString());
            });
        })));
        expect(firstSync).toEqual(['previous', 'previous']);
        expect(getYDoc).toHaveBeenCalledOnce();
    } finally {
        for (const client of clients) {
            client.destroy();
            client.doc.destroy();
        }
        await new Promise<void>(resolve => wss.close(() => resolve()));
        server.close();
        await Promise.all(getYDoc.mock.results.map(result => result.value));
        stored.destroy();
        __clearTestPersistence();
        __resetTestState();
        rmSync(dir, { recursive: true, force: true });
    }
});
