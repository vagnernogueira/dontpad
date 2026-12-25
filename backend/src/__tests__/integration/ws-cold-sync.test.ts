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
    __clearTestPersistence, __resetTestState, __setTestPersistence, __setTestStoragePaths, closeStorage, storageHealthy
} from '../../sync';

it('waits for a pending write after disconnect and reports a late failure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dontpad-drain-'));
    __resetTestState();
    __setTestStoragePaths({ lockFilePath: join(dir, 'locks.json'), metadataFilePath: join(dir, 'meta.json') });
    const write = Promise.withResolvers<null>();
    const stored = new Y.Doc();
    __setTestPersistence({
        getYDoc: async () => stored,
        storeUpdate: () => write.promise
    } as unknown as Parameters<typeof __setTestPersistence>[0]);
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    server.on('connection', (socket, req) => void setupWSConnection(socket, req));
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test address');
    const client = new WebSocket(`ws://127.0.0.1:${address.port}/api/drain`);
    try {
        await once(client, 'message');
        client.close();
        await new Promise<void>(resolve => server.close(() => resolve()));
        const completed = vi.fn();
        const closed = closeStorage().finally(completed);
        await delay(0);
        expect(completed).not.toHaveBeenCalled();
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            write.resolve(null); // y-leveldb reports failed transactions with null
            await expect(closed).rejects.toThrow('Yjs updates failed');
            expect(storageHealthy()).toBe(false);
            expect(log).toHaveBeenCalledWith('Failed to persist a Yjs update');
        } finally {
            log.mockRestore();
        }
    } finally {
        write.resolve(null);
        client.terminate();
        server.close();
        stored.destroy();
        __clearTestPersistence();
        __resetTestState();
        rmSync(dir, { recursive: true, force: true });
    }
});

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

it.each(['read failure', 'last disconnect', 'queue overflow'])('reopens with a fresh read after %s during cold sync', async mode => {
    const dir = mkdtempSync(join(tmpdir(), 'dontpad-reopen-'));
    __resetTestState();
    __setTestStoragePaths({ lockFilePath: join(dir, 'locks.json'), metadataFilePath: join(dir, 'meta.json') });
    const first = Promise.withResolvers<Y.Doc>();
    const fresh = new Y.Doc();
    fresh.getText('codemirror').insert(0, 'fresh');
    const getYDoc = vi.fn(async () => fresh).mockImplementationOnce(() => first.promise);
    const storeUpdate = vi.fn();
    __setTestPersistence({ getYDoc, storeUpdate } as unknown as Parameters<typeof __setTestPersistence>[0]);
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    const setups: Promise<void>[] = [];
    server.on('connection', (socket, req) => setups.push(setupWSConnection(socket, req)));
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test address');
    const url = `ws://127.0.0.1:${address.port}/api`;
    const clients = [new WebSocket(url + '/reopen'), new WebSocket(url + '/reopen')];
    let provider: WebsocketProvider | undefined;
    const obsolete = new Y.Doc();
    obsolete.getText('codemirror').insert(0, 'obsolete');
    try {
        await Promise.all(clients.map(client => once(client, 'open')));
        expect(getYDoc).toHaveBeenCalledOnce();
        const closed = [...server.clients].map(socket => once(socket, 'close'));
        expect(closed).toHaveLength(2);
        if (mode === 'read failure') first.reject(new Error('simulated read failure'));
        else if (mode === 'queue overflow') {
            const codes = clients.map(client => once(client, 'close').then(([code]) => code));
            clients[0].send(Buffer.alloc(1024 * 1024 + 1));
            for (let i = 0; i < 129; i++) clients[1].send(Buffer.alloc(1));
            expect(await Promise.all(codes)).toEqual([1009, 1009]);
        } else clients.forEach(client => client.close());
        await Promise.all(closed);
        expect(server.clients.size).toBe(0);
        expect(storeUpdate).not.toHaveBeenCalled();

        provider = new WebsocketProvider(url, 'reopen', new Y.Doc(), {
            WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket, disableBc: true
        });
        await new Promise<void>(resolve => provider?.on('sync', (synced: boolean) => {
            if (synced) resolve();
        }));
        first.resolve(obsolete);
        await Promise.all(setups);
        expect(getYDoc).toHaveBeenCalledTimes(2);
        expect(storeUpdate).toHaveBeenCalledOnce();
        expect(provider.doc.getText('codemirror').toString()).toBe('fresh');
    } finally {
        first.resolve(obsolete);
        clients.forEach(client => client.terminate());
        provider?.destroy();
        provider?.doc.destroy();
        for (const socket of server.clients) socket.terminate();
        await new Promise<void>(resolve => server.close(() => resolve()));
        fresh.destroy();
        obsolete.destroy();
        __clearTestPersistence();
        __resetTestState();
        rmSync(dir, { recursive: true, force: true });
    }
});
