import * as Y from 'yjs';
import type { IncomingMessage } from 'http';
import type WebSocket from 'ws';
import { LeveldbPersistence } from 'y-leveldb';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

// Use y-leveldb as a backend for storing Yjs documents. We will store it in the db folder.
const dbPath = process.env.YJS_DB_PATH || path.resolve(__dirname, '../db/yjs-data');
let lockFilePath = process.env.DOCUMENT_LOCKS_FILE || path.resolve(__dirname, '../db/document-locks.json');
let metadataFilePath = process.env.DOCUMENT_METADATA_FILE || path.resolve(__dirname, '../db/document-metadata.json');
let persistence: SyncPersistence | null = null;

type YWebsocketPersistenceAdapter = {
    bindState: (docName: string, ydoc: Y.Doc) => void;
    writeState: (docName: string, ydoc: Y.Doc) => Promise<void>;
};

type YWebsocketUtilsModule = {
    docs: Pick<Map<string, Y.Doc>, 'has'>;
    setupWSConnection: (conn: WebSocket, req: IncomingMessage, options: { docName: string }) => void;
    setPersistence: (persistence: YWebsocketPersistenceAdapter) => void;
};

type SyncPersistence = LeveldbPersistence & {
    getAllDocNames: () => Promise<unknown>;
    getYDoc: (docName: string) => Promise<Y.Doc>;
    storeUpdate: (docName: string, update: Uint8Array) => Promise<unknown> | unknown;
    clearDocument?: (docName: string) => Promise<unknown> | unknown;
    clearDoc?: (docName: string) => Promise<unknown> | unknown;
};

type DocumentLockRecord = {
    salt: string;
    passwordHash: string;
    updatedAt: string;
};

type DocumentLocks = Record<string, DocumentLockRecord>;

type DocumentMetadataRecord = {
    createdAt: string;
    updatedAt: string;
};

type DocumentsMetadata = Record<string, DocumentMetadataRecord>;

export type DocumentSummary = {
    name: string;
    createdAt: string;
    updatedAt: string;
    locked: boolean;
    empty: boolean;
    open: boolean;
};

export type ListDocumentSummariesOptions = {
    contentContains?: string;
    contentMatchesRegex?: string;
};

export const TEMPLATE_DIRECTORY_PREFIX = '_tmpl/';

const strictStorage = process.env.DONTPAD_STRICT_STORAGE === '1';
const masterPassword = (process.env.DOCUMENTS_MASTER_PASSWORD || '').trim();

const ensureLockDir = () => {
    const dir = path.dirname(lockFilePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
};

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isDateString = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// Development accepts an uninitialized database. A production restart must never
// silently forget a lock or skip a malformed record, even if other records are valid.
const loadRecords = <T>(file: string, validate: (record: Record<string, unknown>) => boolean): Record<string, T> => {
    if (!strictStorage && !fs.existsSync(file)) return {};
    try {
        if (strictStorage) fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK);
        const data: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (!isObject(data)) throw new Error('Invalid document index');
        const entries = Object.entries(data).filter(([name, record]) => {
            const valid = name.length > 0 && isObject(record) && validate(record);
            if (!valid && strictStorage) throw new Error('Invalid document record');
            return valid;
        });
        return Object.fromEntries(entries) as Record<string, T>;
    } catch {
        // JSON.parse errors may include fragments of user data.
        const message = `Cannot read or validate ${path.basename(file)}`;
        if (strictStorage) throw new Error(message);
        console.error(message);
        return {};
    }
};

const loadLocks = () => loadRecords<DocumentLockRecord>(lockFilePath, record =>
    typeof record.salt === 'string' && typeof record.passwordHash === 'string' &&
    (!strictStorage || (/^[a-f0-9]{32}$/i.test(record.salt) &&
        /^[a-f0-9]{128}$/i.test(record.passwordHash) && isDateString(record.updatedAt)))
);

const loadMetadata = () => loadRecords<DocumentMetadataRecord>(metadataFilePath, record =>
    typeof record.createdAt === 'string' && typeof record.updatedAt === 'string' &&
    (!strictStorage || (isDateString(record.createdAt) && isDateString(record.updatedAt)))
);

const saveLocks = (locks: DocumentLocks) => {
    ensureLockDir();
    fs.writeFileSync(lockFilePath, JSON.stringify(locks, null, 2), 'utf-8');
};

const saveMetadata = (metadata: DocumentsMetadata) => {
    ensureLockDir();
    fs.writeFileSync(metadataFilePath, JSON.stringify(metadata, null, 2), 'utf-8');
};

let documentLocks: DocumentLocks = loadLocks();
let documentsMetadata: DocumentsMetadata = loadMetadata();
const activeDocumentSessions = new Map<string, number>();

const getPersistence = () => {
    if (testPersistence) {
        return testPersistence;
    }
    if (!persistence) {
        if (!strictStorage) fs.mkdirSync(dbPath, { recursive: true });
        persistence = new LeveldbPersistence(dbPath, {
            levelOptions: { createIfMissing: !strictStorage }
        }) as SyncPersistence;
    }
    return persistence;
};

export const initializeStorage = async () => {
    if (!strictStorage) return;
    if (!masterPassword) throw new Error('DOCUMENTS_MASTER_PASSWORD is required');
    fs.accessSync(dbPath, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    fs.accessSync(path.join(dbPath, 'CURRENT'), fs.constants.R_OK);
    // y-leveldb 0.2.0 resolves a failed transaction with null instead of rejecting.
    const names = await getPersistence().getAllDocNames();
    if (!Array.isArray(names)) throw new Error('Cannot open the existing LevelDB');
};

const storeUpdate = async (name: string, update: Uint8Array) => {
    const clock = await getPersistence().storeUpdate(name, update);
    if (clock === null) throw new Error('LevelDB update failed');
};

// Yjs emits updates synchronously. Keep their promises until the write completes,
// including writes for documents whose last client has already disconnected.
const pendingWrites = new Set<Promise<void>>();
let writeFailed = false;

const enqueueUpdate = (name: string, update: Uint8Array) => {
    const write = storeUpdate(name, update).catch(() => {
        writeFailed = true;
        console.error('Failed to persist a Yjs update');
    }).finally(() => pendingWrites.delete(write));
    pendingWrites.add(write);
};

export const storageHealthy = () => !writeFailed;

export const closeStorage = async () => {
    await Promise.all(pendingWrites);
    await persistence?.destroy();
    persistence = null;
    if (writeFailed) throw new Error('One or more Yjs updates failed');
};

export const normalizeDocName = (value: string) => {
    return value
        .split('/')
        .map(part => {
            try {
                return decodeURIComponent(part);
            } catch {
                return part;
            }
        })
        .join('/');
};

export const hashPassword = (password: string, salt: string) => {
    return crypto.scryptSync(password, salt, 64).toString('hex');
};

export const equalsHash = (first: string, second: string) => {
    const a = Buffer.from(first, 'hex');
    const b = Buffer.from(second, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
};

const getDocumentLock = (docName: string): DocumentLockRecord | null => {
    const normalized = normalizeDocName(docName);
    return documentLocks[normalized] ?? null;
};

const getDocumentMetadata = (docName: string): DocumentMetadataRecord | null => {
    const normalized = normalizeDocName(docName);
    return documentsMetadata[normalized] ?? null;
};

const ensureDocumentMetadata = (docName: string, timestamp = new Date().toISOString()) => {
    const normalized = normalizeDocName(docName);
    const current = documentsMetadata[normalized];
    if (current) {
        return current;
    }

    const next: DocumentMetadataRecord = {
        createdAt: timestamp,
        updatedAt: timestamp
    };

    documentsMetadata = {
        ...documentsMetadata,
        [normalized]: next
    };

    saveMetadata(documentsMetadata);
    return next;
};

const touchDocumentUpdatedAt = (docName: string, timestamp = new Date().toISOString()) => {
    const normalized = normalizeDocName(docName);
    const current = ensureDocumentMetadata(normalized, timestamp);
    documentsMetadata = {
        ...documentsMetadata,
        [normalized]: {
            createdAt: current.createdAt,
            updatedAt: timestamp
        }
    };
    saveMetadata(documentsMetadata);
};

const removeDocumentMetadata = (docName: string) => {
    const normalized = normalizeDocName(docName);
    if (!documentsMetadata[normalized]) {
        return;
    }

    const nextMetadata = { ...documentsMetadata };
    delete nextMetadata[normalized];
    documentsMetadata = nextMetadata;
    saveMetadata(documentsMetadata);
};

const moveDocumentMetadata = (fromDocName: string, toDocName: string, timestamp = new Date().toISOString()) => {
    const source = normalizeDocName(fromDocName);
    const target = normalizeDocName(toDocName);

    const sourceMetadata = documentsMetadata[source] ?? ensureDocumentMetadata(source, timestamp);
    const nextMetadata = { ...documentsMetadata };
    delete nextMetadata[source];
    nextMetadata[target] = {
        createdAt: sourceMetadata.createdAt,
        updatedAt: timestamp
    };
    documentsMetadata = nextMetadata;
    saveMetadata(documentsMetadata);
};

const incrementOpenSession = (docName: string) => {
    const normalized = normalizeDocName(docName);
    const current = activeDocumentSessions.get(normalized) ?? 0;
    activeDocumentSessions.set(normalized, current + 1);
};

const decrementOpenSession = (docName: string) => {
    const normalized = normalizeDocName(docName);
    const current = activeDocumentSessions.get(normalized) ?? 0;
    if (current <= 1) {
        activeDocumentSessions.delete(normalized);
        return;
    }
    activeDocumentSessions.set(normalized, current - 1);
};

const isDocumentOpen = (docName: string) => {
    const normalized = normalizeDocName(docName);
    return (activeDocumentSessions.get(normalized) ?? 0) > 0;
};

const moveOpenSessions = (fromDocName: string, toDocName: string) => {
    const source = normalizeDocName(fromDocName);
    const target = normalizeDocName(toDocName);
    const count = activeDocumentSessions.get(source);
    if (!count) {
        return;
    }
    activeDocumentSessions.delete(source);
    activeDocumentSessions.set(target, (activeDocumentSessions.get(target) ?? 0) + count);
};

const removeOpenSessions = (docName: string) => {
    const normalized = normalizeDocName(docName);
    activeDocumentSessions.delete(normalized);
};

const clearDocumentFromPersistence = async (docName: string) => {
    const currentPersistence = getPersistence();
    const clear = currentPersistence.clearDocument ?? currentPersistence.clearDoc;
    if (typeof clear !== 'function') throw new Error('clear_document_not_supported');
    if (await clear.call(currentPersistence, docName) === null) throw new Error('LevelDB clear failed');
};

const canUseMasterPassword = (password: string) => {
    return !!masterPassword && password === masterPassword;
};

const extractQueryParamFromReq = (req: IncomingMessage, key: string) => {
    const rawUrl = req?.url || '';
    const [, rawQuery = ''] = rawUrl.split('?');
    const params = new URLSearchParams(rawQuery);
    return (params.get(key) || '').trim();
};

export const verifyDocumentPassword = (docName: string, password: string) => {
    const lock = getDocumentLock(docName);
    if (!lock) return true;
    if (canUseMasterPassword(password)) return true;
    const candidateHash = hashPassword(password, lock.salt);
    return equalsHash(candidateHash, lock.passwordHash);
};

const extractPasswordFromReq = (req: IncomingMessage) => {
    return extractQueryParamFromReq(req, 'password');
};

const extractTemplateFromReq = (req: IncomingMessage) => {
    return extractQueryParamFromReq(req, 'template');
};

export const isTemplateDocumentName = (docName: string): boolean => {
    const normalized = normalizeDocName(docName).trim();
    return normalized.startsWith(TEMPLATE_DIRECTORY_PREFIX) && normalized.length > TEMPLATE_DIRECTORY_PREFIX.length;
};

export const listDocumentNames = async (): Promise<string[]> => {
    const names = await getPersistence().getAllDocNames();
    return Array.isArray(names)
        ? names.filter((name: unknown): name is string => typeof name === 'string' && name.length > 0).sort((a, b) => a.localeCompare(b))
        : [];
}

export const listTemplateNames = async (): Promise<string[]> => {
    const names = await listDocumentNames();
    return names.filter(isTemplateDocumentName);
}

const writeDocumentContent = async (docName: string, content: string, timestamp = new Date().toISOString()) => {
    const normalized = normalizeDocName(docName);
    const ydoc = await getPersistence().getYDoc(normalized);
    const ytext = ydoc.getText('codemirror');

    ydoc.transact(() => {
        if (ytext.length > 0) {
            ytext.delete(0, ytext.length);
        }

        if (content.length > 0) {
            ytext.insert(0, content);
        }
    });

    await storeUpdate(normalized, Y.encodeStateAsUpdate(ydoc));
    ensureDocumentMetadata(normalized, timestamp);
    touchDocumentUpdatedAt(normalized, timestamp);
};

export const applyTemplateContentIfDocumentEmpty = async (
    docName: string,
    templateDocName: string
): Promise<{ applied: boolean; reason: string }> => {
    const normalizedDocName = normalizeDocName(docName).trim();
    const normalizedTemplateName = normalizeDocName(templateDocName).trim();

    if (!normalizedDocName) {
        return { applied: false, reason: 'document_id_required' };
    }

    if (!isTemplateDocumentName(normalizedTemplateName)) {
        return { applied: false, reason: 'invalid_template_document' };
    }

    const templateNames = await listTemplateNames();
    if (!templateNames.includes(normalizedTemplateName)) {
        return { applied: false, reason: 'template_document_not_found' };
    }

    const currentContent = await getDocumentContent(normalizedDocName);
    if (currentContent.trim().length > 0) {
        return { applied: false, reason: 'document_not_empty' };
    }

    const templateContent = await getDocumentContent(normalizedTemplateName);
    await writeDocumentContent(normalizedDocName, templateContent);

    return { applied: true, reason: 'applied' };
};

export const getDocumentContent = async (docName: string): Promise<string> => {
    const normalized = normalizeDocName(docName);
    const ydoc = await getPersistence().getYDoc(normalized);
    const ytext = ydoc.getText('codemirror');
    return ytext.toString();
}

export const matchesContentContains = (content: string, contentContains = ''): boolean => {
    const normalizedTerm = contentContains.trim().toLowerCase();
    if (!normalizedTerm) {
        return true;
    }

    return content.toLowerCase().includes(normalizedTerm);
}

export const tryCreateCaseInsensitiveRegex = (pattern = ''): RegExp | null => {
    const normalizedPattern = pattern.trim();
    if (!normalizedPattern) {
        return null;
    }

    try {
        return new RegExp(normalizedPattern, 'i');
    } catch {
        return null;
    }
};

export const matchesContentRegex = (content: string, contentMatchesRegex = ''): boolean => {
    const regex = tryCreateCaseInsensitiveRegex(contentMatchesRegex);
    if (!contentMatchesRegex.trim()) {
        return true;
    }

    if (!regex) {
        return false;
    }

    return regex.test(content);
}

export const listDocumentSummaries = async (options: ListDocumentSummariesOptions = {}): Promise<DocumentSummary[]> => {
    const contentContains = options.contentContains?.trim() ?? '';
    const contentMatchesRegex = options.contentMatchesRegex?.trim() ?? '';

    if (contentContains && contentMatchesRegex) {
        throw new Error('content_filter_mode_conflict');
    }

    const contentRegex = contentMatchesRegex
        ? tryCreateCaseInsensitiveRegex(contentMatchesRegex)
        : null;

    if (contentMatchesRegex && !contentRegex) {
        throw new Error('invalid_content_regex');
    }

    const names = await listDocumentNames();

    const summaries = await Promise.all(names.map(async (name) => {
        const metadata = getDocumentMetadata(name) ?? ensureDocumentMetadata(name);
        const content = await getDocumentContent(name);

        if (contentRegex && !contentRegex.test(content)) {
            return null;
        }

        if (!contentRegex && !matchesContentContains(content, contentContains)) {
            return null;
        }

        return {
            name,
            createdAt: metadata.createdAt,
            updatedAt: metadata.updatedAt,
            locked: isDocumentLocked(name),
            empty: content.trim().length === 0,
            open: isDocumentOpen(name)
        } as DocumentSummary;
    }));

    return summaries.filter((summary): summary is DocumentSummary => summary !== null);
}

export const isDocumentLocked = (docName: string): boolean => {
    return !!getDocumentLock(docName);
}

export const setDocumentPassword = (docName: string, password: string) => {
    const normalized = normalizeDocName(docName);
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(password, salt);

    documentLocks = {
        ...documentLocks,
        [normalized]: {
            salt,
            passwordHash,
            updatedAt: new Date().toISOString()
        }
    };

    saveLocks(documentLocks);
};

export const removeDocumentPassword = (docName: string) => {
    const normalized = normalizeDocName(docName);
    if (!documentLocks[normalized]) {
        return;
    }

    const nextLocks = { ...documentLocks };
    delete nextLocks[normalized];
    documentLocks = nextLocks;
    saveLocks(documentLocks);
};

const copyDocumentPassword = (fromDocName: string, toDocName: string) => {
    const source = normalizeDocName(fromDocName);
    const target = normalizeDocName(toDocName);
    if (!documentLocks[source]) {
        return;
    }

    const nextLocks = {
        ...documentLocks,
        [target]: { ...documentLocks[source], updatedAt: new Date().toISOString() }
    };
    saveLocks(nextLocks);
    documentLocks = nextLocks;
};

export const renameDocument = async (fromDocName: string, toDocName: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const from = normalizeDocName(fromDocName).trim();
    const to = normalizeDocName(toDocName).trim();

    if (!from) {
        return { ok: false, error: 'source_document_required' };
    }
    if (!to) {
        return { ok: false, error: 'target_document_required' };
    }
    if (from === to) {
        return { ok: false, error: 'same_document_name' };
    }

    const names = await listDocumentNames();
    if (!names.includes(from)) {
        return { ok: false, error: 'source_document_not_found' };
    }
    if (names.includes(to)) {
        return { ok: false, error: 'target_document_already_exists' };
    }

    const sourceDoc = await getPersistence().getYDoc(from);
    const fullState = Y.encodeStateAsUpdate(sourceDoc);
    // Either name may remain readable after a partial write or clear.
    copyDocumentPassword(from, to);
    await storeUpdate(to, fullState);
    await clearDocumentFromPersistence(from);

    removeDocumentPassword(from);
    moveDocumentMetadata(from, to);
    moveOpenSessions(from, to);

    return { ok: true };
};

export const deleteDocument = async (docName: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const normalized = normalizeDocName(docName).trim();
    if (!normalized) {
        return { ok: false, error: 'document_id_required' };
    }

    const names = await listDocumentNames();
    if (!names.includes(normalized)) {
        return { ok: false, error: 'document_not_found' };
    }

    await clearDocumentFromPersistence(normalized);
    removeDocumentPassword(normalized);
    removeDocumentMetadata(normalized);
    removeOpenSessions(normalized);

    return { ok: true };
};

export const verifyDocumentAccess = (docName: string, password: string): boolean => {
    return verifyDocumentPassword(docName, password.trim());
}

export const verifyDocumentsMasterPassword = (password: string): boolean => {
    if (!masterPassword) return true;
    return password.trim() === masterPassword;
}

export const __setTestStoragePaths = (paths: { lockFilePath?: string; metadataFilePath?: string }) => {
    if (paths.lockFilePath) {
        lockFilePath = paths.lockFilePath;
    }
    if (paths.metadataFilePath) {
        metadataFilePath = paths.metadataFilePath;
    }
    documentLocks = loadLocks();
    documentsMetadata = loadMetadata();
};

export const __resetTestState = () => {
    documentLocks = {};
    documentsMetadata = {};
    activeDocumentSessions.clear();
    writeFailed = false;
    initialReads.clear();
    persistence = null;
    yWebsocketUtils = null;
    yWebsocketPersistenceConfigured = false;
    testWebsocketUtils = null;
};

let testPersistence: SyncPersistence | null = null;
let testWebsocketUtils: YWebsocketUtilsModule | null = null;
let yWebsocketUtils: YWebsocketUtilsModule | null = null;
let yWebsocketPersistenceConfigured = false;

export const __setTestPersistence = (mock: SyncPersistence) => {
    testPersistence = mock;
};

export const __setTestWebsocketUtils = (mock: YWebsocketUtilsModule | null) => {
    testWebsocketUtils = mock;
};

export const __getTestPersistence = () => testPersistence;

export const __clearTestPersistence = () => {
    testPersistence = null;
};

// y-websocket 1.x does not await bindState. Load first, then bind synchronously.
const initialReads = new Map<string, { read: Promise<Y.Doc>; stored?: Y.Doc }>();

const yWebsocketPersistenceAdapter: YWebsocketPersistenceAdapter = {
    bindState: (docName, ydoc) => {
        const stored = initialReads.get(docName)?.stored;
        initialReads.delete(docName);
        if (!stored) throw new Error('Missing initial document state');
        const newUpdates = Y.encodeStateAsUpdate(ydoc);
        Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(stored));
        enqueueUpdate(docName, newUpdates);
        ensureDocumentMetadata(docName);

        ydoc.on('update', (update: Uint8Array) => {
            enqueueUpdate(docName, update);
            touchDocumentUpdatedAt(docName);
        });
    },
    writeState: async () => {}
};

const getYWebsocketUtils = (): YWebsocketUtilsModule => {
    if (testWebsocketUtils) {
        return testWebsocketUtils;
    }

    if (!yWebsocketUtils) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        yWebsocketUtils = require('y-websocket/bin/utils') as YWebsocketUtilsModule;
    }

    if (!yWebsocketPersistenceConfigured) {
        yWebsocketUtils.setPersistence(yWebsocketPersistenceAdapter);
        yWebsocketPersistenceConfigured = true;
    }

    return yWebsocketUtils;
};

export default async function setupWSConnection(conn: WebSocket, req: IncomingMessage) {
    // Extract docName from URL path (e.g. /ws/my-doc -> my-doc)
    // If connection is straight to root we can assign a default or handle it
    const rawPath = (req.url || '').slice(1).split('?')[0] || 'default-doc';
    const normalizedPath = rawPath
        .replace(/^api\//, '')
        .replace(/^ws\//, '')
        .replace(/^socket\//, '');
    const docName = normalizeDocName(normalizedPath || 'default-doc');

    if (isDocumentLocked(docName)) {
        const password = extractPasswordFromReq(req);
        if (!verifyDocumentPassword(docName, password)) {
            conn.close(4403, 'forbidden');
            return;
        }
    }

    // Keep close frames flowing while the first sync and awareness messages wait.
    const pending: ArrayBuffer[] = [];
    let bytes = 0;
    conn.binaryType = 'arraybuffer';
    const enqueue = (message: ArrayBuffer) => {
        bytes += message.byteLength;
        if (bytes > 1024 * 1024 || pending.length >= 128) {
            conn.close(1009, 'Too much data before sync');
            return;
        }
        pending.push(message);
    };
    conn.on('message', enqueue);
    incrementOpenSession(docName);
    conn.once('close', () => {
        conn.off('message', enqueue);
        pending.length = 0;
        decrementOpenSession(docName);
        if (!isDocumentOpen(docName)) initialReads.delete(docName);
    });

    try {
        const templateDocName = extractTemplateFromReq(req);
        if (templateDocName) {
            try {
                await applyTemplateContentIfDocumentEmpty(docName, templateDocName);
            } catch (error) {
                console.error('Failed to apply document template', error);
            }
        }
        if (conn.readyState !== conn.OPEN) return;

        const utils = getYWebsocketUtils();
        if (!utils.docs.has(docName)) {
            const load = initialReads.get(docName) ?? { read: getPersistence().getYDoc(docName) };
            initialReads.set(docName, load);
            const stored = await load.read;
            if (conn.readyState !== conn.OPEN) return;
            if (!stored) throw new Error('Failed to read initial document state');
            load.stored = stored;
        }

        conn.off('message', enqueue);
        utils.setupWSConnection(conn, req, { docName });
        for (const message of pending) conn.emit('message', message, true);
        pending.length = 0;
    } catch {
        console.error('Failed to initialize WebSocket document');
        conn.terminate();
    }
}
