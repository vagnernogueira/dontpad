import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { LeveldbPersistence } from 'y-leveldb';
import { WebsocketProvider } from 'y-websocket';

let dir: string;
let db: string;
let locks: string;
let metadata: string;
let child: ChildProcess;

beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dontpad-lifecycle-'));
    db = join(dir, 'yjs-data');
    locks = join(dir, 'document-locks.json');
    metadata = join(dir, 'document-metadata.json');
    writeFileSync(locks, '{}');
    writeFileSync(metadata, '{}');
    const store = new LeveldbPersistence(db);
    await store.getAllDocNames();
    await store.destroy();
});

afterEach(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGKILL');
        await exited;
    }
    rmSync(dir, { recursive: true, force: true });
});

const start = (master = 'test-only') => {
    child = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', `
        const { server } = require('./src/server');
        server.once('listening', () => process.send(server.address()));
    `], {
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        env: {
            ...process.env,
            PORT: '0', HOST: '127.0.0.1', NODE_ENV: 'production',
            DONTPAD_STRICT_STORAGE: '1', DOCUMENTS_MASTER_PASSWORD: master,
            YJS_DB_PATH: db, DOCUMENT_LOCKS_FILE: locks, DOCUMENT_METADATA_FILE: metadata
        }
    });
    let stderr = '';
    child.stderr?.on('data', chunk => { stderr += chunk; });
    const exited = once(child, 'exit');
    const startup = Promise.race([
        once(child, 'message').then(([address]) => address),
        exited.then(() => null)
    ]);
    return { startup, exited, stderr: () => stderr };
};

it.each([
    ['empty master password', () => {}, 'DOCUMENTS_MASTER_PASSWORD'],
    ['missing locks', () => rmSync(locks), 'document-locks.json'],
    ['broken locks', () => writeFileSync(locks, '{"sensitive":'), 'document-locks.json'],
    ['malformed lock entry', () => writeFileSync(locks, '{"private":{"salt":"x","passwordHash":"y"}}'), 'document-locks.json'],
    ['malformed metadata entry', () => writeFileSync(metadata, '{"private":{"createdAt":"","updatedAt":true}}'), 'document-metadata.json'],
    ['missing CURRENT', () => rmSync(join(db, 'CURRENT')), 'CURRENT'],
    ['invalid LevelDB', () => writeFileSync(join(db, 'CURRENT'), 'MANIFEST-999999\n'), 'LevelDB']
] as const)('does not listen with %s', async (reason, invalidate, expected) => {
    invalidate();
    const server = start(reason === 'empty master password' ? '  ' : 'test-only');
    expect(await server.startup).toBeNull();
    expect(await server.exited).toEqual([1, null]);
    expect(server.stderr()).toContain(expected);
    expect(server.stderr()).not.toContain('sensitive');
    if (reason === 'missing CURRENT') expect(existsSync(join(db, 'CURRENT'))).toBe(false);
});

it('refuses to listen while another writer holds the database', async () => {
    const owner = new LeveldbPersistence(db);
    try {
        expect(await owner.getAllDocNames()).toEqual([]);
        const server = start();
        expect(await server.startup).toBeNull();
        expect(await server.exited).toEqual([1, null]);
        expect(server.stderr()).toContain('Cannot open the existing LevelDB');
        expect(await owner.getAllDocNames()).toEqual([]);
    } finally {
        await owner.destroy();
    }
});

it.each(['SIGTERM', 'SIGINT'] as const)('drains a live Yjs session on %s and reopens the same database', async signal => {
    const server = start();
    const address = await server.startup;
    expect(address, server.stderr()).toMatchObject({ address: '127.0.0.1' });
    const base = `127.0.0.1:${address.port}`;
    const health = await fetch(`http://${base}/api/health`);
    expect(await health.json()).toEqual({ status: 'ok' });
    const clients = [new Y.Doc(), new Y.Doc()].map(doc => new WebsocketProvider(`ws://${base}/api`, 'restart', doc, {
        WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket, disableBc: true
    }));
    try {
        await Promise.all(clients.map(provider => new Promise<void>(resolve => {
            provider.on('sync', (synced: boolean) => { if (synced) resolve(); });
        })));
        const [writer, observer] = clients;
        const closed = once(writer.ws as unknown as WebSocket, 'close');
        const observed = new Promise<void>(resolve => observer.doc.once('update', () => resolve()));
        writer.doc.getText('codemirror').insert(0, 'last change');
        await observed;
        expect(observer.doc.getText('codemirror').toString()).toBe('last change');
        child.kill(signal);
        const [code] = await closed;
        expect(code).toBe(1001);
    } finally {
        for (const client of clients) {
            client.destroy();
            client.doc.destroy();
        }
    }
    expect(await server.exited, server.stderr()).toEqual([0, null]);
    const reopened = start();
    const next = await reopened.startup;
    expect(next, reopened.stderr()).toMatchObject({ address: '127.0.0.1' });
    const response = await fetch(`http://127.0.0.1:${next.port}/api/public-document-content?documentId=restart`);
    expect(await response.json()).toEqual({ documentId: 'restart', content: 'last change' });
    child.kill(signal);
    expect(await reopened.exited).toEqual([0, null]);
}, 10000);
