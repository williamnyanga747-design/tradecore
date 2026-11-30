import {
  Branch,
  Store,
  SupportChatMessage,
  SupportChatThread,
  TeamChatAttachment,
  TeamChatMessage,
  TeamChatThread,
  TeamChatThreadType,
  User
} from '../types';
import { sameId } from './idUtils';
import { getUserAssignedBranchIds, normalizeRole } from './rbacHelper';

export const MAX_CHAT_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf'
]);

export function canAccessSupportChat(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  if (!user) return false;
  const rawRole = String(user.role || '').trim().toLowerCase();
  if (rawRole === 'agent') return false;
  const canonical = normalizeRole(user);
  return canonical === 'Super Admin' || canonical === 'Admin';
}

export function isSuperAdminUser(user: Pick<User, 'role' | 'isRoot' | 'username'> | null | undefined): boolean {
  return normalizeRole(user) === 'Super Admin';
}

export function getCanonicalSupportThreadId(companyId: number | string): string {
  return `support_co_${String(companyId).trim()}`;
}

export function getOrCreateCanonicalSupportThread(params: {
  threads: SupportChatThread[];
  companyId: number | string;
  companyName: string;
  companyAdminUserId?: number | string | null;
  companyAdminName?: string;
}): { thread: SupportChatThread; threads: SupportChatThread[]; created: boolean } {
  const canonicalId = getCanonicalSupportThreadId(params.companyId);
  const existing = (params.threads || []).find(
    t => t.id === canonicalId || sameId(t.companyId, params.companyId)
  );
  if (existing) {
    return { thread: existing, threads: params.threads, created: false };
  }
  const nowIso = new Date().toISOString();
  const thread: SupportChatThread = {
    id: canonicalId,
    companyId: params.companyId,
    companyName: params.companyName || `Company #${params.companyId}`,
    companyAdminUserId: params.companyAdminUserId ?? null,
    companyAdminName: params.companyAdminName || 'Company Admin',
    lastMessagePreview: '',
    lastMessageAt: nowIso,
    unreadForCompanyAdmin: 0,
    unreadForSuperAdmin: 0,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  return {
    thread,
    threads: [thread, ...(params.threads || [])],
    created: true
  };
}

export function getUsersInSameCompany(users: User[], companyId: number | string | null | undefined): User[] {
  if (companyId == null || String(companyId).trim() === '') return [];
  return (users || []).filter(u => {
    if (!u || u.isDeleted || u.status === 'Blocked') return false;
    const uCo = u.companyId ?? u.company_id;
    return uCo != null && sameId(uCo, companyId);
  });
}

export function validateGroupCreationMembers(params: {
  creator: User;
  memberUsers: User[];
  companyId: number | string;
}): { ok: boolean; error?: string; validMemberIds: Array<number | string> } {
  const isSuper = isSuperAdminUser(params.creator);
  if (!isSuper) {
    const creatorCo = params.creator.companyId ?? params.creator.company_id;
    if (creatorCo == null || !sameId(creatorCo, params.companyId)) {
      return { ok: false, error: 'Cannot create a group outside your own company.', validMemberIds: [] };
    }
  }
  const invalid = (params.memberUsers || []).find(m => {
    const mCo = m.companyId ?? m.company_id;
    return mCo == null || !sameId(mCo, params.companyId);
  });
  if (invalid) {
    return {
      ok: false,
      error: `User "${invalid.name || invalid.username}" belongs to another company and cannot be added.`,
      validMemberIds: []
    };
  }
  const ids = Array.from(
    new Set([params.creator.id, ...(params.memberUsers || []).map(m => m.id)].map(x => String(x)))
  ).map(idStr => {
    const found = [params.creator, ...(params.memberUsers || [])].find(u => String(u.id) === idStr);
    return found ? found.id : idStr;
  });

  return { ok: true, validMemberIds: ids };
}

export function isUserMemberOfThread(user: User | null | undefined, thread: TeamChatThread | null | undefined): boolean {
  if (!user || !thread) return false;
  const isSuper = isSuperAdminUser(user);
  const userCo = user.companyId ?? user.company_id;
  if (!isSuper && (userCo == null || !sameId(userCo, thread.companyId))) {
    return false;
  }
  if (thread.type === 'company_group') {
    return isSuper || (userCo != null && sameId(userCo, thread.companyId));
  }
  if (isSuper) return true;
  if (normalizeRole(user) === 'Admin' && sameId(userCo, thread.companyId)) return true;
  return (thread.memberUserIds || []).some(id => sameId(id, user.id));
}

export function canForwardMessageToThread(sender: User | null | undefined, targetThread: TeamChatThread | null | undefined): boolean {
  if (!sender || !targetThread) return false;
  const senderCo = sender.companyId ?? sender.company_id;
  if (isSuperAdminUser(sender)) return true;
  if (senderCo == null || !sameId(senderCo, targetThread.companyId)) return false;
  return isUserMemberOfThread(sender, targetThread);
}

export function canDeleteTeamMessage(params: {
  user: User | null | undefined;
  message: TeamChatMessage;
  stores?: Store[];
  branches?: Branch[];
}): boolean {
  const { user, message, stores = [] } = params;
  if (!user || !message) return false;
  const role = normalizeRole(user);
  const userCo = user.companyId ?? user.company_id;

  if (role === 'Super Admin') return true;
  if (userCo == null || !sameId(userCo, message.companyId)) return false;

  // Company Admin can delete any message in own company (no time limit)
  if (role === 'Admin') return true;

  // Branch Admin can delete messages in own Branch only
  if (role === 'Branch Administrator') {
    if (sameId(message.senderUserId, user.id)) return true;
    const assignedBranchIds = getUserAssignedBranchIds(user);
    if (assignedBranchIds.length === 0) return false;
    let msgBranchId = message.branchId != null ? String(message.branchId) : '';
    if (!msgBranchId && message.storeId != null) {
      const st = stores.find(s => sameId(s.id, message.storeId));
      if (st?.branchId != null) msgBranchId = String(st.branchId);
    }
    return Boolean(msgBranchId && assignedBranchIds.some(bid => sameId(bid, msgBranchId)));
  }

  // Normal user can delete only own messages (no time limit)
  return sameId(message.senderUserId, user.id);
}

export function canEditTeamMessage(user: User | null | undefined, message: TeamChatMessage): boolean {
  if (!user || !message || message.isDeleted) return false;
  return sameId(message.senderUserId, user.id);
}

export function searchTeamMessagesPlainText(messages: TeamChatMessage[], query: string): TeamChatMessage[] {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return messages;
  return (messages || []).filter(m => {
    if (m.isDeleted) return false;
    const bodyMatch = String(m.body || '').toLowerCase().includes(q);
    const senderMatch = String(m.senderName || '').toLowerCase().includes(q);
    const attachMatch = (m.attachments || []).some(
      a => String(a.name || '').toLowerCase().includes(q) || String(a.orderNumber || '').toLowerCase().includes(q)
    );
    return bodyMatch || senderMatch || attachMatch;
  });
}

export interface FormattedTextSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

export interface FormattedLineBlock {
  kind: 'bullet' | 'paragraph';
  spans: FormattedTextSpan[];
}

/**
 * Parses **bold**, *italic*, and leading `- ` / `* ` bullets into pure AST nodes
 * (never builds raw HTML strings; safe against HTML injection).
 */
export function parseSafeChatFormatting(rawText: string): FormattedLineBlock[] {
  const text = String(rawText || '');
  const lines = text.split(/\r?\n/);
  return lines.map(line => {
    const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
    const kind: 'bullet' | 'paragraph' = bulletMatch ? 'bullet' : 'paragraph';
    const content = bulletMatch ? bulletMatch[1] : line;
    const spans = tokenizeInlineFormatting(content);
    return { kind, spans };
  });
}

function tokenizeInlineFormatting(line: string): FormattedTextSpan[] {
  const spans: FormattedTextSpan[] = [];
  let i = 0;
  let plain = '';

  const flushPlain = () => {
    if (plain) {
      spans.push({ text: plain });
      plain = '';
    }
  };

  while (i < line.length) {
    if (line[i] === '*' && line[i + 1] === '*') {
      const end = line.indexOf('**', i + 2);
      if (end > i + 2) {
        flushPlain();
        spans.push({ text: line.slice(i + 2, end), bold: true });
        i = end + 2;
        continue;
      }
    }
    if (line[i] === '*') {
      const end = line.indexOf('*', i + 1);
      if (end > i + 1) {
        flushPlain();
        spans.push({ text: line.slice(i + 1, end), italic: true });
        i = end + 1;
        continue;
      }
    }
    plain += line[i];
    i += 1;
  }
  flushPlain();
  if (spans.length === 0) spans.push({ text: '' });
  return spans;
}

export function validateChatAttachment(att: Partial<TeamChatAttachment>): { ok: boolean; error?: string } {
  if (!att || !att.kind) {
    return { ok: false, error: 'Attachment type is required.' };
  }
  if (att.kind === 'product' || att.kind === 'order') {
    return { ok: true };
  }
  if (att.sizeBytes != null && att.sizeBytes > MAX_CHAT_ATTACHMENT_BYTES) {
    return { ok: false, error: 'Attachment exceeds the 10 MB maximum file size.' };
  }
  if (att.mimeType && !ALLOWED_UPLOAD_MIMES.has(att.mimeType.toLowerCase())) {
    return { ok: false, error: 'Only Image (PNG/JPG/WEBP/GIF) or PDF files are supported.' };
  }
  if (att.dataUrl) {
    // Approximate decoded size from base64 length
    const commaIdx = att.dataUrl.indexOf(',');
    const b64Len = commaIdx >= 0 ? att.dataUrl.length - commaIdx - 1 : att.dataUrl.length;
    const approxBytes = Math.ceil((b64Len * 3) / 4);
    if (approxBytes > MAX_CHAT_ATTACHMENT_BYTES) {
      return { ok: false, error: 'Attachment exceeds the 10 MB maximum file size.' };
    }
  }
  return { ok: true };
}

export function computeReadReceiptStatus(
  msg: TeamChatMessage,
  thread: TeamChatThread | undefined
): 'sent' | 'delivered' | 'read' {
  const others = (thread?.memberUserIds || []).filter(id => !sameId(id, msg.senderUserId));
  const readCount = Object.keys(msg.readBy || {}).filter(uid => !sameId(uid, msg.senderUserId)).length;
  if (readCount > 0 && (others.length === 0 || readCount >= 1)) {
    return 'read';
  }
  const deliveredCount = Object.keys(msg.deliveredTo || {}).filter(uid => !sameId(uid, msg.senderUserId)).length;
  if (deliveredCount > 0) return 'delivered';
  return 'sent';
}

export function sortSupportThreadsNewestFirst(threads: SupportChatThread[]): SupportChatThread[] {
  return [...(threads || [])].sort((a, b) =>
    String(b.lastMessageAt || b.updatedAt || b.createdAt).localeCompare(
      String(a.lastMessageAt || a.updatedAt || a.createdAt)
    )
  );
}

export function sortTeamThreadsNewestFirst(threads: TeamChatThread[]): TeamChatThread[] {
  return [...(threads || [])].sort((a, b) =>
    String(b.lastMessageAt || b.updatedAt || b.createdAt).localeCompare(
      String(a.lastMessageAt || a.updatedAt || a.createdAt)
    )
  );
}

export function buildTeamDirectThreadId(companyId: number | string, userA: number | string, userB: number | string): string {
  const pair = [String(userA), String(userB)].sort();
  return `dm_co_${companyId}_${pair[0]}_${pair[1]}`;
}

export function applyRateLimitCacheState<T>(
  cachedItems: T[],
  httpStatus: number
): { items: T[]; rateLimited: boolean; notice: string | null } {
  if (httpStatus === 429) {
    return {
      items: cachedItems,
      rateLimited: true,
      notice: 'Waiting, retrying...'
    };
  }
  return {
    items: cachedItems,
    rateLimited: false,
    notice: null
  };
}

export function formatSupportMessagesForThread(messages: SupportChatMessage[], threadId: string): SupportChatMessage[] {
  return (messages || [])
    .filter(m => m.threadId === threadId)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

export function describeGroupTypeLabel(type: TeamChatThreadType): string {
  switch (type) {
    case 'direct': return 'Direct Message';
    case 'branch_group': return 'Branch Group';
    case 'store_group': return 'Store Group';
    case 'company_group': return 'All Company Group';
    case 'custom_group': return 'Custom Group';
  }
}
