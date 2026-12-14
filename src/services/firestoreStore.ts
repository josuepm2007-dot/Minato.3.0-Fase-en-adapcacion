import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  BackupKeyEntry,
  ChatMessage,
  Conversation,
  ProviderType,
  UploadedAttachment,
} from '../types';
import {
  sanitizeBackupKeys,
  sanitizeClientApiKey,
} from '../utils/providerStorage';

export interface StoredFirestoreProvider {
  id: string;
  name: string;
  type: ProviderType;
  url: string;
  model: string;
  key: string;
  backupKeys: BackupKeyEntry[];
  enabled: boolean;
  priority: number;
}

function toIsoString(ts: unknown): string {
  if (ts instanceof Timestamp) {
    return ts.toDate().toISOString();
  }
  if (
    ts &&
    typeof ts === 'object' &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    return (ts as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function makeDocId(prefix: string): string {
  const ts = String(Date.now()).padStart(14, '0');
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${ts}_${rand}`;
}

export function providerDocId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return slug || 'custom_provider';
}

export async function ensureUserProfile(
  user: User
): Promise<{ selectedProvider: string }> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        email: (user.email || '').slice(0, 254),
        displayName: (user.displayName || '').slice(0, 120),
        selectedProvider: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { selectedProvider: '' };
    }
    const data = snap.data();
    return {
      selectedProvider:
        typeof data?.selectedProvider === 'string' ? data.selectedProvider : '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveSelectedProviderPref(
  uid: string,
  selectedProvider: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      selectedProvider: selectedProvider.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUserConversations(
  uid: string
): Promise<Conversation[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    const items: Conversation[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Nueva conversación'),
        created_at: toIsoString(data.createdAt),
        updated_at: toIsoString(data.updatedAt),
        message_count: Number(data.messageCount || 0),
      };
    });
    return items.sort((a, b) => {
      const cmp = b.updated_at.localeCompare(a.updated_at);
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createUserConversation(
  uid: string,
  title = 'Nueva conversación'
): Promise<Conversation> {
  const id = makeDocId('conv');
  const path = `users/${uid}/conversations/${id}`;
  const cleanTitle = (title || 'Nueva conversación').trim().slice(0, 120);
  try {
    await setDoc(doc(db, 'users', uid, 'conversations', id), {
      ownerId: uid,
      title: cleanTitle || 'Nueva conversación',
      messageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id,
      title: cleanTitle || 'Nueva conversación',
      created_at: now,
      updated_at: now,
      message_count: 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameUserConversation(
  uid: string,
  conversationId: string,
  newTitle: string
): Promise<void> {
  const cleanTitle = newTitle.trim().slice(0, 120);
  if (!cleanTitle) {
    throw new Error('El título de la conversación no puede estar vacío.');
  }
  const path = `users/${uid}/conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', conversationId), {
      title: cleanTitle,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUserConversation(
  uid: string,
  conversationId: string
): Promise<void> {
  const msgsPath = `users/${uid}/conversations/${conversationId}/messages`;
  try {
    while (true) {
      const q = query(
        collection(db, 'users', uid, 'conversations', conversationId, 'messages'),
        where('ownerId', '==', uid),
        limit(200)
      );
      const snap = await getDocs(q);
      if (snap.empty) break;
      const batch = writeBatch(db);
      for (const m of snap.docs) {
        batch.delete(m.ref);
      }
      await batch.commit();
      if (snap.size < 200) break;
    }
    await deleteDoc(doc(db, 'users', uid, 'conversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, msgsPath);
  }
}

export async function listConversationMessages(
  uid: string,
  conversationId: string
): Promise<ChatMessage[]> {
  const path = `users/${uid}/conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(500)
    );
    const snap = await getDocs(q);
    const list: ChatMessage[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        conversation_id: conversationId,
        role: data.role === 'assistant' ? 'assistant' : 'user',
        content: String(data.content || ''),
        provider: String(data.provider || ''),
        model: String(data.model || ''),
        created_at: toIsoString(data.createdAt),
        ...(Array.isArray(data.attachments) && data.attachments.length > 0
          ? { attachments: data.attachments as UploadedAttachment[] }
          : {}),
      };
    });
    return list.sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function compactAttachmentsForFirestore(
  attachments?: UploadedAttachment[]
): UploadedAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.slice(0, 10).map((a) => ({
    id: String(a.id).slice(0, 80),
    filename: String(a.filename).slice(0, 200),
    size: Number(a.size || 0),
    sha256: String(a.sha256 || '').slice(0, 64),
    formatId: String(a.formatId || 'unknown').slice(0, 64),
    formatName: String(a.formatName || '').slice(0, 120),
    category: String(a.category || 'other').slice(0, 64),
    categoryName: String(a.categoryName || '').slice(0, 120),
    mimeType: String(a.mimeType || '').slice(0, 120),
    detectionMethod: a.detectionMethod,
    supportedLevel: a.supportedLevel,
    validationStatus: a.validationStatus,
    warnings: (a.warnings || []).slice(0, 5).map((w) => String(w).slice(0, 200)),
    errors: (a.errors || []).slice(0, 5).map((e) => String(e).slice(0, 200)),
    metadata: {},
    extractedPreview: String(a.extractedPreview || '').slice(0, 600),
    extractedLength: Number(a.extractedLength || 0),
    hasInlineImage: Boolean(a.hasInlineImage),
  }));
}

export async function addUserMessage(
  uid: string,
  conversationId: string,
  input: {
    role: 'user' | 'assistant';
    content: string;
    provider?: string;
    model?: string;
    attachments?: UploadedAttachment[];
  },
  autoTitle?: string
): Promise<ChatMessage> {
  const msgId = makeDocId('msg');
  const path = `users/${uid}/conversations/${conversationId}/messages/${msgId}`;
  const compactAttachments = compactAttachmentsForFirestore(input.attachments);
  try {
    const batch = writeBatch(db);
    const msgRef = doc(
      db,
      'users',
      uid,
      'conversations',
      conversationId,
      'messages',
      msgId
    );
    batch.set(msgRef, {
      ownerId: uid,
      conversationId,
      role: input.role,
      content: input.content.slice(0, 200000),
      provider: (input.provider || '').slice(0, 80),
      model: (input.model || '').slice(0, 160),
      ...(compactAttachments ? { attachments: compactAttachments } : {}),
      createdAt: serverTimestamp(),
    });

    const convRef = doc(db, 'users', uid, 'conversations', conversationId);
    batch.update(convRef, {
      messageCount: increment(1),
      updatedAt: serverTimestamp(),
      ...(autoTitle ? { title: autoTitle.slice(0, 120) } : {}),
    });

    await batch.commit();
    return {
      id: msgId,
      conversation_id: conversationId,
      role: input.role,
      content: input.content,
      provider: input.provider || '',
      model: input.model || '',
      created_at: new Date().toISOString(),
      ...(compactAttachments ? { attachments: compactAttachments } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listUserProviders(
  uid: string
): Promise<StoredFirestoreProvider[]> {
  const path = `users/${uid}/providers`;
  try {
    const q = query(
      collection(db, 'users', uid, 'providers'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const activeKey = sanitizeClientApiKey(String(data.key || ''));
      const rawBackups = Array.isArray(data.backupKeys)
        ? (data.backupKeys as BackupKeyEntry[])
        : [];
      return {
        id: d.id,
        name: String(data.name || ''),
        type: (data.type || 'auto') as ProviderType,
        url: String(data.url || ''),
        model: String(data.model || ''),
        key: activeKey,
        backupKeys: sanitizeBackupKeys(rawBackups, activeKey),
        enabled: data.enabled !== false,
        priority: Number(data.priority || 100),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserProvider(
  uid: string,
  input: {
    name: string;
    oldName?: string;
    type: ProviderType;
    url: string;
    model: string;
    key?: string;
    backupKeys?: BackupKeyEntry[];
    keepExistingKey?: boolean;
    enabled: boolean;
    priority: number;
  }
): Promise<void> {
  const newId = providerDocId(input.name);
  const oldId = input.oldName ? providerDocId(input.oldName) : null;
  const path = `users/${uid}/providers/${newId}`;
  try {
    let existingKey = '';
    let existingUrl = '';
    let existingBackupKeys: BackupKeyEntry[] = [];
    if (oldId && oldId !== newId) {
      const oldRef = doc(db, 'users', uid, 'providers', oldId);
      const oldSnap = await getDoc(oldRef);
      if (oldSnap.exists()) {
        existingUrl = String(oldSnap.data()?.url || '');
        existingKey = sanitizeClientApiKey(String(oldSnap.data()?.key || ''));
        if (Array.isArray(oldSnap.data()?.backupKeys)) {
          existingBackupKeys = oldSnap.data()?.backupKeys as BackupKeyEntry[];
        }
        await deleteDoc(oldRef);
      }
    }

    const ref = doc(db, 'users', uid, 'providers', newId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      if (!existingUrl) {
        existingUrl = String(snap.data()?.url || '');
      }
      if (!existingKey) {
        existingKey = sanitizeClientApiKey(String(snap.data()?.key || ''));
      }
      if (existingBackupKeys.length === 0 && Array.isArray(snap.data()?.backupKeys)) {
        existingBackupKeys = snap.data()?.backupKeys as BackupKeyEntry[];
      }
    }

    const getOrigin = (raw: string) => {
      try {
        return new URL(raw.trim()).origin.toLowerCase();
      } catch {
        return '';
      }
    };
    const domainChanged = Boolean(
      existingUrl && getOrigin(existingUrl) !== getOrigin(input.url)
    );
    const cleanInputKey = sanitizeClientApiKey(input.key || '');
    const resolvedKey = domainChanged
      ? cleanInputKey
      : input.keepExistingKey && !cleanInputKey
        ? existingKey
        : cleanInputKey || (input.key === undefined ? existingKey : '');

    const rawBackups = domainChanged
      ? input.backupKeys
      : input.backupKeys !== undefined
        ? input.backupKeys
        : existingBackupKeys;
    const cleanBackups = sanitizeBackupKeys(rawBackups, resolvedKey);

    const payload = {
      name: input.name.trim().slice(0, 80),
      type: input.type,
      url: input.url.trim().slice(0, 500),
      model: input.model.trim().slice(0, 160),
      key: resolvedKey.slice(0, 500),
      backupKeys: cleanBackups,
      enabled: Boolean(input.enabled),
      priority: Math.max(1, Math.min(999, Math.round(Number(input.priority) || 100))),
      updatedAt: serverTimestamp(),
    };

    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserProvider(
  uid: string,
  name: string
): Promise<void> {
  const id = providerDocId(name);
  const path = `users/${uid}/providers/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'providers', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
