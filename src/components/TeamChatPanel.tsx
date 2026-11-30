import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bold,
  Check,
  CheckCheck,
  Copy,
  Edit3,
  FileText,
  Forward,
  Headphones,
  Image as ImageIcon,
  Italic,
  List,
  Lock,
  MessageSquare,
  MoreVertical,
  Package,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  Branch,
  Company,
  SalesOrder,
  StockItem,
  Store,
  SupportChatMessage,
  SupportChatThread,
  TeamChatAttachment,
  TeamChatMessage,
  TeamChatThread,
  TeamChatThreadType,
  User,
} from '../types';
import {
  applyRateLimitCacheState,
  canAccessSupportChat,
  canDeleteTeamMessage,
  canEditTeamMessage,
  canForwardMessageToThread,
  computeReadReceiptStatus,
  describeGroupTypeLabel,
  formatSupportMessagesForThread,
  getOrCreateCanonicalSupportThread,
  getUsersInSameCompany,
  isSuperAdminUser,
  MAX_CHAT_ATTACHMENT_BYTES,
  parseSafeChatFormatting,
  searchTeamMessagesPlainText,
  sortSupportThreadsNewestFirst,
  sortTeamThreadsNewestFirst,
  validateChatAttachment,
  validateGroupCreationMembers,
} from '../utils/teamChatHelper';
import {
  connectChatWebSocket,
  deleteTeamMessageApi,
  editTeamMessageApi,
  listSupportChatApi,
  listTeamChatApi,
  markSupportReadApi,
  markTeamReceiptApi,
  sendSupportMessageApi,
  sendTeamMessageApi,
  TeamChatCompanyUser,
  upsertTeamThreadApi,
} from '../utils/chatAndSalesClient';
import { sameId } from '../utils/idUtils';

interface TeamChatPanelProps {
  currentUser: User;
  activeCompanyId: string | number | null;
  companies: Company[];
  users: User[];
  branches: Branch[];
  stores: Store[];
  stockItems: StockItem[];
  salesOrders: SalesOrder[];
  baseCurrencySymbol: string;
  initialTab?: 'team' | 'support';
  teamThreads: TeamChatThread[];
  teamMessages: TeamChatMessage[];
  supportThreads: SupportChatThread[];
  supportMessages: SupportChatMessage[];
  onTeamThreadsChange: (next: TeamChatThread[]) => void;
  onTeamMessagesChange: (next: TeamChatMessage[]) => void;
  onSupportThreadsChange: (next: SupportChatThread[]) => void;
  onSupportMessagesChange: (next: SupportChatMessage[]) => void;
  onNavigateToOrder?: (orderId: string | number, orderNumber?: string) => void;
  onNavigateToProduct?: (productId: string | number) => void;
}

export const TeamChatPanel: React.FC<TeamChatPanelProps> = ({
  currentUser,
  activeCompanyId,
  companies,
  users,
  branches,
  stores,
  stockItems,
  salesOrders,
  baseCurrencySymbol,
  initialTab = 'team',
  teamThreads,
  teamMessages,
  supportThreads,
  supportMessages,
  onTeamThreadsChange,
  onTeamMessagesChange,
  onSupportThreadsChange,
  onSupportMessagesChange,
  onNavigateToOrder,
  onNavigateToProduct,
}) => {
  const canSupport = canAccessSupportChat(currentUser);
  const isSuperAdmin = isSuperAdminUser(currentUser);
  const resolvedCompanyId = useMemo(() => {
    const cid =
      activeCompanyId != null && String(activeCompanyId) !== 'all'
        ? activeCompanyId
        : currentUser.companyId ?? (currentUser as any).company_id ?? null;
    return cid != null && String(cid).trim() !== '' ? String(cid) : '';
  }, [activeCompanyId, currentUser]);

  // If non-Company-Admin directly accesses initialTab='support', lock UI to Access Denied state
  const isUnauthorizedSupportEntry = initialTab === 'support' && !canSupport;
  const [activeTab, setActiveTab] = useState<'team' | 'support'>(
    initialTab === 'support' ? 'support' : 'team'
  );

  useEffect(() => {
    if (initialTab === 'support') setActiveTab('support');
    else setActiveTab('team');
  }, [initialTab]);

  // Team Chat local UI state
  const [selectedThreadId, setSelectedThreadId] = useState<string>('');
  const [sidebarQuery, setSidebarQuery] = useState<string>('');
  const [inChatQuery, setInChatQuery] = useState<string>('');
  const [showInChatSearch, setShowInChatSearch] = useState<boolean>(false);
  const [composerText, setComposerText] = useState<string>('');
  const [pendingAttachments, setPendingAttachments] = useState<TeamChatAttachment[]>([]);
  const [replyingTo, setReplyingTo] = useState<TeamChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<TeamChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState<string>('');
  const [forwardingMsg, setForwardingMsg] = useState<TeamChatMessage | null>(null);
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [companyUsersFromApi, setCompanyUsersFromApi] = useState<TeamChatCompanyUser[]>([]);
  const [teamNotice, setTeamNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sending, setSending] = useState<boolean>(false);

  // Modals (New DM / New Group / Attach Product / Attach Order)
  const [showDmModal, setShowDmModal] = useState<boolean>(false);
  const [showGroupModal, setShowGroupModal] = useState<boolean>(false);
  const [showProductPicker, setShowProductPicker] = useState<boolean>(false);
  const [showOrderPicker, setShowOrderPicker] = useState<boolean>(false);
  const [pickerSearch, setPickerSearch] = useState<string>('');
  const [groupName, setGroupName] = useState<string>('');
  const [groupType, setGroupType] = useState<TeamChatThreadType>('custom_group');
  const [groupBranchId, setGroupBranchId] = useState<string>('');
  const [groupStoreId, setGroupStoreId] = useState<string>('');
  const [groupMembers, setGroupMembers] = useState<string[]>([]);
  const [groupAdmins, setGroupAdmins] = useState<string[]>([String(currentUser.id)]);

  // Support Chat UI state
  const [selectedSupportThreadId, setSelectedSupportThreadId] = useState<string>('');
  const [supportQuery, setSupportQuery] = useState<string>('');
  const [supportBody, setSupportBody] = useState<string>('');
  const [supportOrderRef, setSupportOrderRef] = useState<string>('');
  const [supportAttachments, setSupportAttachments] = useState<TeamChatAttachment[]>([]);
  const [supportNotice, setSupportNotice] = useState<string | null>(null);
  const [supportDeniedError, setSupportDeniedError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const supportFileInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Strict same-company user list (NEVER mixes another company)
  const sameCompanyUsers = useMemo(() => {
    const localList = getUsersInSameCompany(users, resolvedCompanyId);
    const map = new Map<string, User>();
    localList.forEach(u => map.set(String(u.id), u));
    companyUsersFromApi.forEach(u => {
      if (resolvedCompanyId && String(u.companyId) !== resolvedCompanyId) return;
      if (!map.has(String(u.id))) {
        map.set(String(u.id), {
          id: u.id as any,
          name: u.name,
          username: u.username,
          email: '',
          firstLogin: false,
          role: u.role as any,
          companyId: u.companyId as any,
          branchId: u.branchId as any,
          storeId: u.storeId as any,
          status: 'Active',
        });
      }
    });
    return Array.from(map.values());
  }, [users, companyUsersFromApi, resolvedCompanyId]);

  const activeCompanyName = useMemo(() => {
    const co = companies.find(c => sameId(c.id, resolvedCompanyId));
    return co?.name || (resolvedCompanyId ? `Company #${resolvedCompanyId}` : 'Platform');
  }, [companies, resolvedCompanyId]);

  // Ref caches so WebSocket handlers always see latest collections without resetting polling intervals
  const teamThreadsRef = useRef(teamThreads);
  teamThreadsRef.current = teamThreads;
  const teamMessagesRef = useRef(teamMessages);
  teamMessagesRef.current = teamMessages;
  const supportThreadsRef = useRef(supportThreads);
  supportThreadsRef.current = supportThreads;
  const supportMessagesRef = useRef(supportMessages);
  supportMessagesRef.current = supportMessages;

  // WebSocket live connection
  const wsControlRef = useRef<{ updatePresence: (tab: 'team' | 'support', tid?: string) => void; close: () => void } | null>(null);

  useEffect(() => {
    if (!currentUser?.id || isUnauthorizedSupportEntry) return;
    const ctrl = connectChatWebSocket({
      userId: currentUser.id,
      companyId: resolvedCompanyId,
      role: currentUser.role,
      initialTab: activeTab,
      initialThreadId: activeTab === 'team' ? selectedThreadId : selectedSupportThreadId,
      onEvent: ev => {
        if (ev.type === 'presence:update' && (!resolvedCompanyId || String(ev.companyId) === resolvedCompanyId)) {
          if (Array.isArray(ev.onlineUserIds)) setOnlineUserIds(ev.onlineUserIds.map(String));
        } else if (ev.type === 'team:thread_upsert' && ev.thread && String(ev.thread.companyId) === resolvedCompanyId) {
          const exists = teamThreadsRef.current.some(t => String(t.id) === String(ev.thread.id));
          const next = exists
            ? teamThreadsRef.current.map(t => (String(t.id) === String(ev.thread.id) ? ev.thread : t))
            : [ev.thread, ...teamThreadsRef.current];
          onTeamThreadsChange(next);
        } else if (ev.type === 'team:message' && ev.message && String(ev.message.companyId) === resolvedCompanyId) {
          const exists = teamMessagesRef.current.some(m => String(m.id) === String(ev.message.id));
          if (!exists) {
            onTeamMessagesChange([...teamMessagesRef.current, ev.message]);
          }
          if (ev.thread) {
            const hasThread = teamThreadsRef.current.some(t => String(t.id) === String(ev.thread.id));
            onTeamThreadsChange(
              hasThread
                ? teamThreadsRef.current.map(t => (String(t.id) === String(ev.thread.id) ? ev.thread : t))
                : [ev.thread, ...teamThreadsRef.current]
            );
          }
        } else if (ev.type === 'team:message_update' && ev.message && String(ev.message.companyId) === resolvedCompanyId) {
          onTeamMessagesChange(
            teamMessagesRef.current.map(m => (String(m.id) === String(ev.message.id) ? ev.message : m))
          );
        } else if (ev.type === 'team:receipt' && String(ev.companyId) === resolvedCompanyId) {
          const uid = String(ev.userId);
          const ts = String(ev.timestamp || new Date().toISOString());
          onTeamMessagesChange(
            teamMessagesRef.current.map(m => {
              if (String(m.threadId) !== String(ev.threadId)) return m;
              const deliveredTo = { ...(m.deliveredTo || {}), [uid]: m.deliveredTo?.[uid] || ts };
              const readBy =
                ev.status === 'read' ? { ...(m.readBy || {}), [uid]: m.readBy?.[uid] || ts } : m.readBy;
              return { ...m, deliveredTo, readBy };
            })
          );
        } else if (ev.type === 'support:message' && ev.message && canSupport) {
          if (!isSuperAdmin && String(ev.message.companyId) !== resolvedCompanyId) return;
          const exists = supportMessagesRef.current.some(m => String(m.id) === String(ev.message.id));
          if (!exists) {
            onSupportMessagesChange([...supportMessagesRef.current, ev.message]);
          }
          if (ev.thread) {
            const hasT = supportThreadsRef.current.some(t => String(t.id) === String(ev.thread.id));
            onSupportThreadsChange(
              hasT
                ? supportThreadsRef.current.map(t => (String(t.id) === String(ev.thread.id) ? ev.thread : t))
                : [ev.thread, ...supportThreadsRef.current]
            );
          }
        } else if (ev.type === 'support:receipt' && ev.thread && canSupport) {
          if (!isSuperAdmin && String(ev.thread.companyId) !== resolvedCompanyId) return;
          onSupportThreadsChange(
            supportThreadsRef.current.map(t => (String(t.id) === String(ev.thread.id) ? ev.thread : t))
          );
        }
      },
    });
    wsControlRef.current = ctrl;
    return () => {
      ctrl.close();
      wsControlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, resolvedCompanyId, canSupport, isUnauthorizedSupportEntry]);

  useEffect(() => {
    wsControlRef.current?.updatePresence(
      activeTab,
      activeTab === 'team' ? selectedThreadId : selectedSupportThreadId
    );
  }, [activeTab, selectedThreadId, selectedSupportThreadId]);

  // ACTIVE-TAB-ONLY FETCH & BACKUP SYNC (ZERO cross-tab polling; 429 cache preservation)
  const syncActiveTabOnce = useCallback(async () => {
    if (isUnauthorizedSupportEntry) return;
    if (activeTab === 'team') {
      if (!resolvedCompanyId) return;
      const res = await listTeamChatApi({
        companyId: resolvedCompanyId,
        userId: currentUser.id,
      });
      if (res.rateLimited) {
        const preserved = applyRateLimitCacheState(teamMessagesRef.current, 429);
        setTeamNotice(preserved.notice);
        return;
      }
      if (res.ok && res.data) {
        setTeamNotice(null);
        setSupportNotice(null);
        const incomingThreads = res.data.threads || [];
        const otherCompanyThreads = teamThreadsRef.current.filter(
          t => String(t.companyId) !== resolvedCompanyId
        );
        onTeamThreadsChange([...otherCompanyThreads, ...incomingThreads]);

        const incomingMessages = res.data.messages || [];
        const otherCompanyMsgs = teamMessagesRef.current.filter(
          m => String(m.companyId) !== resolvedCompanyId
        );
        onTeamMessagesChange([...otherCompanyMsgs, ...incomingMessages]);

        if (Array.isArray(res.data.companyUsers)) setCompanyUsersFromApi(res.data.companyUsers);
        if (Array.isArray(res.data.onlineUserIds)) setOnlineUserIds(res.data.onlineUserIds.map(String));
      }
    } else if (activeTab === 'support') {
      if (!canSupport) {
        setSupportDeniedError('Access Denied: Support Chat is restricted to Company Admins and Super Admins.');
        return;
      }
      const res = await listSupportChatApi({ userId: currentUser.id });
      if (res.rateLimited) {
        const preserved = applyRateLimitCacheState(supportMessagesRef.current, 429);
        setSupportNotice(preserved.notice);
        return;
      }
      if (res.accessDenied) {
        setSupportDeniedError(res.error || 'Access Denied');
        return;
      }
      if (res.ok && res.data) {
        setSupportNotice(null);
        setSupportDeniedError(null);
        if (Array.isArray(res.data.threads)) onSupportThreadsChange(res.data.threads);
        if (Array.isArray(res.data.messages)) onSupportMessagesChange(res.data.messages);
      }
    }
  }, [
    activeTab,
    canSupport,
    currentUser.id,
    isUnauthorizedSupportEntry,
    onSupportMessagesChange,
    onSupportThreadsChange,
    onTeamMessagesChange,
    onTeamThreadsChange,
    resolvedCompanyId,
  ]);

  useEffect(() => {
    syncActiveTabOnce();
    const timer = setInterval(syncActiveTabOnce, 15000);
    return () => clearInterval(timer);
  }, [syncActiveTabOnce]);

  // Company-isolated Team Chat threads & messages
  const companyThreads = useMemo(() => {
    if (!resolvedCompanyId) return [];
    const scoped = (teamThreads || []).filter(t => {
      if (!t || String(t.companyId) !== resolvedCompanyId) return false;
      if (isSuperAdmin || String(currentUser.role) === 'Admin' || t.type === 'company_group') return true;
      return (t.memberUserIds || []).some(uid => sameId(uid, currentUser.id));
    });
    return sortTeamThreadsNewestFirst(scoped);
  }, [teamThreads, resolvedCompanyId, isSuperAdmin, currentUser]);

  // Ensure default thread selection stays valid inside active company
  useEffect(() => {
    if (companyThreads.length === 0) {
      if (selectedThreadId) setSelectedThreadId('');
      return;
    }
    if (!selectedThreadId || !companyThreads.some(t => t.id === selectedThreadId)) {
      setSelectedThreadId(companyThreads[0].id);
    }
  }, [companyThreads, selectedThreadId]);

  const activeThread = useMemo(
    () => companyThreads.find(t => t.id === selectedThreadId) || null,
    [companyThreads, selectedThreadId]
  );

  // Mark active Team thread messages read when opening/viewing
  useEffect(() => {
    if (activeTab !== 'team' || !activeThread || !resolvedCompanyId) return;
    const hasUnread = teamMessages.some(
      m =>
        m.threadId === activeThread.id &&
        String(m.companyId) === resolvedCompanyId &&
        !sameId(m.senderUserId, currentUser.id) &&
        !m.readBy?.[String(currentUser.id)]
    );
    if (hasUnread) {
      markTeamReceiptApi(activeThread.id, 'read', currentUser.id).then(res => {
        if (res.ok) {
          const ts = new Date().toISOString();
          const uid = String(currentUser.id);
          onTeamMessagesChange(
            teamMessagesRef.current.map(m =>
              m.threadId === activeThread.id
                ? {
                    ...m,
                    deliveredTo: { ...(m.deliveredTo || {}), [uid]: m.deliveredTo?.[uid] || ts },
                    readBy: { ...(m.readBy || {}), [uid]: m.readBy?.[uid] || ts },
                  }
                : m
            )
          );
        }
      });
    }
  }, [activeTab, activeThread, resolvedCompanyId, currentUser.id, teamMessages, onTeamMessagesChange]);

  // Filtered Sidebar items (Plain-text search across groups, users, and message text inside own company ONLY)
  const filteredSidebarThreads = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return companyThreads;
    const matchingThreadIdsFromMsgs = new Set(
      searchTeamMessagesPlainText(
        teamMessages.filter(m => String(m.companyId) === resolvedCompanyId),
        q
      ).map(m => m.threadId)
    );
    return companyThreads.filter(t => {
      if (t.name.toLowerCase().includes(q)) return true;
      if ((t.lastMessagePreview || '').toLowerCase().includes(q)) return true;
      if (matchingThreadIdsFromMsgs.has(t.id)) return true;
      return (t.memberUserIds || []).some(uid => {
        const u = sameCompanyUsers.find(cu => sameId(cu.id, uid));
        return u && (u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q));
      });
    });
  }, [companyThreads, sidebarQuery, teamMessages, resolvedCompanyId, sameCompanyUsers]);

  const matchingSidebarUsers = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return [];
    return sameCompanyUsers.filter(
      u =>
        !sameId(u.id, currentUser.id) &&
        (u.name.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          String(u.role || '').toLowerCase().includes(q))
    );
  }, [sidebarQuery, sameCompanyUsers, currentUser.id]);

  // Messages inside currently opened thread (with plain-text search filter)
  const activeThreadMessages = useMemo(() => {
    if (!activeThread) return [];
    const base = teamMessages
      .filter(m => m.threadId === activeThread.id && String(m.companyId) === resolvedCompanyId)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    if (!inChatQuery.trim()) return base;
    return searchTeamMessagesPlainText(base, inChatQuery);
  }, [activeThread, teamMessages, resolvedCompanyId, inChatQuery]);

  // Auto-scroll when message count increases
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThreadMessages.length, activeTab, selectedSupportThreadId]);

  const threadDisplayName = (t: TeamChatThread) => {
    if (t.type === 'direct') {
      const otherId = (t.memberUserIds || []).find(id => !sameId(id, currentUser.id));
      const other = sameCompanyUsers.find(u => sameId(u.id, otherId));
      return other ? `${other.name}` : t.name;
    }
    return t.name;
  };

  const isDirectUserOnline = (t: TeamChatThread): boolean => {
    if (t.type !== 'direct') return false;
    const otherId = (t.memberUserIds || []).find(id => !sameId(id, currentUser.id));
    return otherId != null && onlineUserIds.includes(String(otherId));
  };

  const unreadCountForThread = (threadId: string) => {
    const uid = String(currentUser.id);
    return teamMessages.filter(
      m =>
        m.threadId === threadId &&
        String(m.companyId) === resolvedCompanyId &&
        !m.isDeleted &&
        !sameId(m.senderUserId, uid) &&
        !m.readBy?.[uid]
    ).length;
  };

  // Start / Open 1-to-1 DM
  const handleStartDm = async (targetUser: TeamChatCompanyUser | User) => {
    const res = await upsertTeamThreadApi({
      type: 'direct',
      name: targetUser.name || targetUser.username,
      memberUserIds: [currentUser.id, targetUser.id],
      adminUserIds: [currentUser.id, targetUser.id],
      userId: currentUser.id,
    });
    if (!res.ok) {
      setErrorBanner(res.error || 'Could not start direct message.');
      return;
    }
    if (res.data?.thread) {
      const th = res.data.thread;
      const exists = teamThreads.some(t => t.id === th.id);
      if (!exists) onTeamThreadsChange([th, ...teamThreads]);
      setSelectedThreadId(th.id);
      setShowDmModal(false);
    }
  };

  // Create Group (Branch / Store / All Company / Custom) — strictly own company
  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if (!groupName.trim()) {
      setErrorBanner('Group name is required.');
      return;
    }
    let resolvedMemberIds = [...groupMembers];
    if (groupType === 'company_group') {
      resolvedMemberIds = sameCompanyUsers.map(u => String(u.id));
    } else if (groupType === 'branch_group' && groupBranchId) {
      resolvedMemberIds = sameCompanyUsers
        .filter(u => sameId(u.branchId, groupBranchId) || String(u.role) === 'Admin')
        .map(u => String(u.id));
    } else if (groupType === 'store_group' && groupStoreId) {
      resolvedMemberIds = sameCompanyUsers
        .filter(u => sameId(u.storeId, groupStoreId) || String(u.role) === 'Admin')
        .map(u => String(u.id));
    }
    if (!resolvedMemberIds.includes(String(currentUser.id))) {
      resolvedMemberIds.push(String(currentUser.id));
    }

    const memberObjs = resolvedMemberIds
      .map(id => sameCompanyUsers.find(u => sameId(u.id, id)))
      .filter(Boolean) as User[];

    const check = validateGroupCreationMembers({
      creator: currentUser,
      memberUsers: memberObjs,
      companyId: resolvedCompanyId,
    });
    if (!check.ok) {
      setErrorBanner(check.error || 'Cross-company user rejected.');
      return;
    }

    const res = await upsertTeamThreadApi({
      type: groupType,
      name: groupName.trim(),
      memberUserIds: check.validMemberIds,
      adminUserIds: groupAdmins,
      branchId: groupType === 'branch_group' && groupBranchId ? groupBranchId : null,
      storeId: groupType === 'store_group' && groupStoreId ? groupStoreId : null,
      userId: currentUser.id,
    });
    if (!res.ok) {
      setErrorBanner(res.error || 'Failed to create group.');
      return;
    }
    if (res.data?.thread) {
      onTeamThreadsChange([res.data.thread, ...teamThreads.filter(t => t.id !== res.data!.thread.id)]);
      setSelectedThreadId(res.data.thread.id);
      setShowGroupModal(false);
      setGroupName('');
      setGroupMembers([]);
    }
  };

  // Handle File Upload (Image or PDF <= 10 MB)
  const handleFileUpload = (files: FileList | null, target: 'team' | 'support') => {
    if (!files || files.length === 0) return;
    setErrorBanner(null);
    Array.from(files).forEach(file => {
      if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
        setErrorBanner(`"${file.name}" exceeds the 10 MB limit.`);
        return;
      }
      const isPdf = file.type === 'application/pdf';
      const isImage = file.type.startsWith('image/');
      if (!isPdf && !isImage) {
        setErrorBanner(`"${file.name}" is unsupported. Only Images and PDFs up to 10 MB are allowed.`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const att: TeamChatAttachment = {
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: isPdf ? 'pdf' : 'image',
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          dataUrl,
        };
        const check = validateChatAttachment(att);
        if (!check.ok) {
          setErrorBanner(check.error || 'Invalid attachment.');
          return;
        }
        if (target === 'support') {
          setSupportAttachments(prev => [...prev, att]);
        } else {
          setPendingAttachments(prev => [...prev, att]);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  // Send Team Message
  const handleSendTeamMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeThread || sending) return;
    const trimmed = composerText.trim();
    if (!trimmed && pendingAttachments.length === 0) return;
    setSending(true);
    setErrorBanner(null);
    const clientMsgId = `tm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const res = await sendTeamMessageApi({
      threadId: activeThread.id,
      body: trimmed,
      replyToMessageId: replyingTo?.id || null,
      replyToSenderName: replyingTo?.senderName || null,
      replyToPreview: replyingTo ? (replyingTo.body || '[Attachment]').slice(0, 120) : null,
      attachments: pendingAttachments,
      clientMessageId: clientMsgId,
      userId: currentUser.id,
    });

    if (res.rateLimited) {
      setTeamNotice('Waiting, retrying...');
      setSending(false);
      return;
    }
    if (!res.ok) {
      setErrorBanner(res.error || 'Failed to send message.');
      setSending(false);
      return;
    }

    if (res.data?.message) {
      const exists = teamMessagesRef.current.some(m => m.id === res.data!.message.id);
      if (!exists) {
        onTeamMessagesChange([...teamMessagesRef.current, res.data.message]);
      }
    }
    if (res.data?.thread) {
      onTeamThreadsChange(
        teamThreadsRef.current.map(t => (t.id === res.data!.thread.id ? res.data!.thread : t))
      );
    }
    setComposerText('');
    setPendingAttachments([]);
    setReplyingTo(null);
    setSending(false);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMsg || !editDraft.trim()) return;
    const res = await editTeamMessageApi(editingMsg.id, editDraft.trim(), currentUser.id);
    if (!res.ok) {
      setErrorBanner(res.error || 'Failed to edit message.');
      return;
    }
    if (res.data?.message) {
      onTeamMessagesChange(
        teamMessagesRef.current.map(m => (m.id === res.data!.message.id ? res.data!.message : m))
      );
    }
    setEditingMsg(null);
    setEditDraft('');
  };

  const handleDeleteMessage = async (msg: TeamChatMessage) => {
    setOpenMenuMsgId(null);
    const res = await deleteTeamMessageApi(msg.id, currentUser.id);
    if (!res.ok) {
      setErrorBanner(res.error || 'Permission denied.');
      return;
    }
    if (res.data?.message) {
      onTeamMessagesChange(
        teamMessagesRef.current.map(m => (m.id === res.data!.message.id ? res.data!.message : m))
      );
    }
  };

  const handleForwardToThread = async (targetThread: TeamChatThread) => {
    if (!forwardingMsg) return;
    if (!canForwardMessageToThread(currentUser, targetThread)) {
      setErrorBanner('Cross-company forwarding is forbidden.');
      return;
    }
    const res = await sendTeamMessageApi({
      threadId: targetThread.id,
      body: forwardingMsg.body || '[Forwarded attachment]',
      forwardedFromMessageId: forwardingMsg.id,
      attachments: forwardingMsg.attachments || [],
      userId: currentUser.id,
    });
    if (res.ok && res.data?.message) {
      onTeamMessagesChange([...teamMessagesRef.current, res.data.message]);
      if (res.data.thread) {
        onTeamThreadsChange(
          teamThreadsRef.current.map(t => (t.id === res.data!.thread.id ? res.data!.thread : t))
        );
      }
      setSelectedThreadId(targetThread.id);
    } else if (!res.ok) {
      setErrorBanner(res.error || 'Could not forward message.');
    }
    setForwardingMsg(null);
  };

  const handleCopyMessage = (msg: TeamChatMessage) => {
    setOpenMenuMsgId(null);
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(msg.body || '').catch(() => {});
    }
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const applyFormatSnippet = (prefix: string, suffix = '') => {
    setComposerText(prev => (prev ? `${prev} ${prefix}text${suffix}` : `${prefix}text${suffix}`));
  };

  // Company-scoped products & orders for Link Cards
  const companyProducts = useMemo(
    () =>
      stockItems.filter(p => !resolvedCompanyId || sameId((p as any).companyId ?? (p as any).company_id, resolvedCompanyId)),
    [stockItems, resolvedCompanyId]
  );

  const companyOrders = useMemo(
    () =>
      salesOrders
        .filter(o => !o.isDeleted && (!resolvedCompanyId || sameId(o.companyId ?? (o as any).company_id, resolvedCompanyId)))
        .sort((a, b) => String(b.date).localeCompare(String(a.date))),
    [salesOrders, resolvedCompanyId]
  );

  // Support Chat threads (Sorted Descending Newest First; Admin sees own canonical thread, Super Admin sees all companies)
  const visibleSupportThreads = useMemo(() => {
    if (!canSupport) return [];
    let list = [...(supportThreads || [])];
    if (!isSuperAdmin && resolvedCompanyId) {
      list = list.filter(t => sameId(t.companyId, resolvedCompanyId));
      if (list.length === 0) {
        const canonical = getOrCreateCanonicalSupportThread({
          threads: [],
          companyId: resolvedCompanyId,
          companyName: activeCompanyName,
          companyAdminUserId: currentUser.id,
          companyAdminName: currentUser.name,
        });
        list = [canonical.thread];
      }
    }
    const q = supportQuery.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          t =>
            t.companyName.toLowerCase().includes(q) ||
            t.companyAdminName.toLowerCase().includes(q) ||
            (t.lastMessagePreview || '').toLowerCase().includes(q)
        )
      : list;
    return sortSupportThreadsNewestFirst(filtered);
  }, [canSupport, supportThreads, isSuperAdmin, resolvedCompanyId, activeCompanyName, currentUser, supportQuery]);

  useEffect(() => {
    if (visibleSupportThreads.length === 0) return;
    if (!selectedSupportThreadId || !visibleSupportThreads.some(t => t.id === selectedSupportThreadId)) {
      setSelectedSupportThreadId(visibleSupportThreads[0].id);
    }
  }, [visibleSupportThreads, selectedSupportThreadId]);

  const activeSupportThread = useMemo(
    () => visibleSupportThreads.find(t => t.id === selectedSupportThreadId) || visibleSupportThreads[0] || null,
    [visibleSupportThreads, selectedSupportThreadId]
  );

  const activeSupportMessages = useMemo(
    () => (activeSupportThread ? formatSupportMessagesForThread(supportMessages, activeSupportThread.id) : []),
    [supportMessages, activeSupportThread]
  );

  useEffect(() => {
    if (activeTab !== 'support' || !canSupport || !activeSupportThread) return;
    const unread = isSuperAdmin
      ? activeSupportThread.unreadForSuperAdmin
      : activeSupportThread.unreadForCompanyAdmin;
    if (unread > 0) {
      markSupportReadApi(activeSupportThread.id, currentUser.id).then(res => {
        if (res.ok && res.data?.thread) {
          onSupportThreadsChange(
            supportThreadsRef.current.map(t => (t.id === res.data!.thread.id ? res.data!.thread : t))
          );
        }
      });
    }
  }, [activeTab, canSupport, activeSupportThread, isSuperAdmin, currentUser.id, onSupportThreadsChange]);

  const handleSendSupportMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSupport || sending) return;
    const trimmed = supportBody.trim();
    const orderRefVal = supportOrderRef.trim();
    if (!trimmed && !orderRefVal && supportAttachments.length === 0) return;
    const targetCompanyId = isSuperAdmin ? activeSupportThread?.companyId : resolvedCompanyId;
    if (!targetCompanyId) return;

    setSending(true);
    setErrorBanner(null);
    const res = await sendSupportMessageApi({
      companyId: targetCompanyId,
      body: trimmed,
      orderRef: orderRefVal || null,
      attachments: supportAttachments,
      clientMessageId: `sm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: currentUser.id,
    });
    if (res.rateLimited) {
      setSupportNotice('Waiting, retrying...');
      setSending(false);
      return;
    }
    if (!res.ok) {
      setErrorBanner(res.error || 'Failed to send support message.');
      setSending(false);
      return;
    }
    if (res.data?.message) {
      onSupportMessagesChange([...supportMessagesRef.current, res.data.message]);
    }
    if (res.data?.thread) {
      const exists = supportThreadsRef.current.some(t => t.id === res.data!.thread.id);
      onSupportThreadsChange(
        exists
          ? supportThreadsRef.current.map(t => (t.id === res.data!.thread.id ? res.data!.thread : t))
          : [res.data.thread, ...supportThreadsRef.current]
      );
      setSelectedSupportThreadId(res.data.thread.id);
    }
    setSupportBody('');
    setSupportOrderRef('');
    setSupportAttachments([]);
    setSending(false);
  };

  // Strict Access Denied UI for non-Company-Admin accessing Support Chat directly
  if (isUnauthorizedSupportEntry) {
    return (
      <div
        data-testid="support-chat-access-denied"
        className="bg-white rounded-xl border border-rose-200 shadow-sm p-10 text-center max-w-lg mx-auto mt-10"
      >
        <div className="w-14 h-14 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">Access Denied</h2>
        <p className="text-sm text-slate-600 mt-2">
          Support Chat with Super Admin is restricted exclusively to Company Administrators and Super Admin.
        </p>
        <button
          type="button"
          onClick={() => setActiveTab('team')}
          className="mt-5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
        >
          Return to Team Chat
        </button>
      </div>
    );
  }

  const renderFormattedBody = (text: string) => {
    const blocks = parseSafeChatFormatting(text);
    return (
      <div className="space-y-1 text-sm leading-relaxed break-words">
        {blocks.map((block, bIdx) => {
          const content = block.spans.map((sp, sIdx) => {
            if (sp.bold) return <strong key={sIdx} className="font-bold">{sp.text}</strong>;
            if (sp.italic) return <em key={sIdx} className="italic">{sp.text}</em>;
            return <React.Fragment key={sIdx}>{sp.text}</React.Fragment>;
          });
          if (block.kind === 'bullet') {
            return (
              <div key={bIdx} className="flex items-start gap-1.5 pl-1">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-75" />
                <span>{content}</span>
              </div>
            );
          }
          return <p key={bIdx}>{content}</p>;
        })}
      </div>
    );
  };

  const renderAttachments = (attachments?: TeamChatAttachment[], isMine?: boolean) => {
    if (!attachments || attachments.length === 0) return null;
    return (
      <div className="mt-2 space-y-2">
        {attachments.map(att => {
          if (att.kind === 'image' && att.dataUrl) {
            return (
              <div key={att.id} className="rounded-lg overflow-hidden border border-black/10 max-w-xs bg-white">
                <img src={att.dataUrl} alt={att.name} className="max-h-56 w-full object-cover" />
                <div className="px-2.5 py-1 text-[11px] text-slate-600 truncate bg-slate-50">{att.name}</div>
              </div>
            );
          }
          if (att.kind === 'pdf') {
            return (
              <a
                key={att.id}
                href={att.dataUrl || '#'}
                download={att.name}
                className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-xs transition-colors ${
                  isMine
                    ? 'bg-white/15 border-white/25 text-white hover:bg-white/25'
                    : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-5 h-5 shrink-0 text-rose-500" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate">{att.name}</div>
                  <div className="text-[10px] opacity-75">
                    PDF • {att.sizeBytes ? `${(att.sizeBytes / 1024).toFixed(0)} KB` : 'Document'}
                  </div>
                </div>
              </a>
            );
          }
          if (att.kind === 'product') {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => att.productId != null && onNavigateToProduct?.(att.productId)}
                className="w-full text-left flex items-center gap-2.5 p-2.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-950 hover:bg-indigo-100 transition-colors text-xs"
              >
                <Package className="w-5 h-5 shrink-0 text-indigo-600" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold truncate">{att.name}</div>
                  <div className="text-[11px] text-indigo-700 tabular-nums">
                    {att.productCode ? `${att.productCode} • ` : ''}
                    {att.productPrice != null ? `${baseCurrencySymbol}${att.productPrice.toLocaleString()}` : 'Product Link'}
                  </div>
                </div>
              </button>
            );
          }
          if (att.kind === 'order') {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => att.orderId != null && onNavigateToOrder?.(att.orderId, att.orderNumber)}
                className="w-full text-left flex items-center gap-2.5 p-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-950 hover:bg-emerald-100 transition-colors text-xs"
              >
                <ShoppingBag className="w-5 h-5 shrink-0 text-emerald-600" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold truncate">Order {att.orderNumber || att.name}</div>
                  <div className="text-[11px] text-emerald-700 tabular-nums">
                    {att.orderCustomerName ? `${att.orderCustomerName} • ` : ''}
                    {att.orderTotal != null ? `${baseCurrencySymbol}${att.orderTotal.toLocaleString()}` : 'Open Sales Order'}
                  </div>
                </div>
              </button>
            );
          }
          return null;
        })}
      </div>
    );
  };

  const renderReadTicks = (msg: TeamChatMessage) => {
    if (!activeThread || !sameId(msg.senderUserId, currentUser.id)) return null;
    const status = computeReadReceiptStatus(msg, activeThread);
    const readEntries = Object.entries(msg.readBy || {})
      .filter(([uid]) => !sameId(uid, currentUser.id))
      .map(([uid, ts]) => {
        const u = sameCompanyUsers.find(x => sameId(x.id, uid));
        return `${u?.name || uid}: ${new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      });
    const tooltip =
      readEntries.length > 0
        ? `Read by ${readEntries.join(', ')}`
        : status === 'delivered'
        ? 'Delivered'
        : 'Sent';

    return (
      <span title={tooltip} className="inline-flex items-center ml-1.5">
        {status === 'read' ? (
          <CheckCheck className="w-3.5 h-3.5 text-sky-300" />
        ) : status === 'delivered' ? (
          <CheckCheck className="w-3.5 h-3.5 text-white/70" />
        ) : (
          <Check className="w-3.5 h-3.5 text-white/70" />
        )}
      </span>
    );
  };

  return (
    <div
      data-testid="team-chat-panel"
      className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-[calc(100vh-145px)] min-h-[600px]"
    >
      {/* Top Workspace Header & Unified Tabs */}
      <div className="px-5 py-3 border-b border-slate-200 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold leading-tight">Team Chat & Communications</h1>
            <p className="text-[11px] text-slate-300 flex items-center gap-1.5">
              <Lock className="w-3 h-3 text-emerald-400" />
              {activeCompanyName} • Company-Isolated Real-Time Sync
            </p>
          </div>
        </div>

        {/* Two Tabs Inside One Panel: Team Chat + (Company Admin / Super Admin ONLY) Support Chat */}
        <div className="flex items-center gap-1.5 bg-slate-800 p-1 rounded-lg border border-slate-700">
          <button
            type="button"
            data-testid="tab-team-chat"
            onClick={() => setActiveTab('team')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              activeTab === 'team' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Team Chat
          </button>

          {canSupport && (
            <button
              type="button"
              data-testid="tab-support-chat"
              onClick={() => setActiveTab('support')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                activeTab === 'support' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Headphones className="w-3.5 h-3.5" />
              Support Chat
              {supportThreads.reduce(
                (s, t) => s + (isSuperAdmin ? t.unreadForSuperAdmin || 0 : t.unreadForCompanyAdmin || 0),
                0
              ) > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                  {supportThreads.reduce(
                    (s, t) => s + (isSuperAdmin ? t.unreadForSuperAdmin || 0 : t.unreadForCompanyAdmin || 0),
                    0
                  )}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Inline Alert Banners */}
      {(errorBanner || teamNotice || supportNotice) && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{errorBanner || (activeTab === 'team' ? teamNotice : supportNotice)}</span>
          </div>
          {errorBanner && (
            <button type="button" onClick={() => setErrorBanner(null)} className="text-amber-700 hover:text-amber-950">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: TEAM CHAT WORKSPACE                                            */}
      {/* ===================================================================== */}
      {activeTab === 'team' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* LEFT PANE: Search + New DM/Group + Company Threads */}
          <aside className="w-80 border-r border-slate-200 bg-slate-50/60 flex flex-col shrink-0">
            <div className="p-3 border-b border-slate-200 space-y-2.5 bg-white">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  data-testid="team-chat-sidebar-search"
                  value={sidebarQuery}
                  onChange={e => setSidebarQuery(e.target.value)}
                  placeholder="Search messages, users, groups..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  data-testid="new-dm-btn"
                  onClick={() => setShowDmModal(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                  1-to-1 Chat
                </button>
                <button
                  type="button"
                  data-testid="new-group-btn"
                  onClick={() => setShowGroupModal(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Group
                </button>
              </div>
            </div>

            {/* Thread List + Direct User Search Hits */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {matchingSidebarUsers.length > 0 && (
                <div className="p-2 bg-emerald-50/50">
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                    Company Staff Matches
                  </div>
                  {matchingSidebarUsers.map(u => (
                    <button
                      key={String(u.id)}
                      type="button"
                      onClick={() => {
                        handleStartDm(u);
                        setSidebarQuery('');
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-white flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            onlineUserIds.includes(String(u.id)) ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                        />
                        <span className="font-semibold text-slate-800 truncate">{u.name}</span>
                      </div>
                      <span className="text-[10px] text-slate-500 shrink-0">{u.role}</span>
                    </button>
                  ))}
                </div>
              )}

              {filteredSidebarThreads.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {teamNotice
                    ? 'Waiting, retrying...'
                    : 'No chats yet. Start a 1-to-1 chat or create a group within your company.'}
                </div>
              ) : (
                filteredSidebarThreads.map(t => {
                  const isActive = activeThread?.id === t.id;
                  const unread = unreadCountForThread(t.id);
                  const online = isDirectUserOnline(t);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      data-testid={`thread-item-${t.id}`}
                      onClick={() => setSelectedThreadId(t.id)}
                      className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors ${
                        isActive ? 'bg-emerald-50 border-r-2 border-emerald-600' : 'hover:bg-white'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <div
                          className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold ${
                            t.type === 'direct'
                              ? 'bg-sky-100 text-sky-700'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {t.type === 'direct' ? (
                            threadDisplayName(t).slice(0, 2).toUpperCase()
                          ) : (
                            <Users className="w-4 h-4" />
                          )}
                        </div>
                        {t.type === 'direct' && (
                          <span
                            title={online ? 'Online' : 'Offline'}
                            className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                              online ? 'bg-emerald-500' : 'bg-slate-300'
                            }`}
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {threadDisplayName(t)}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                            {t.lastMessageAt
                              ? new Date(t.lastMessageAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : ''}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-[11px] text-slate-500 truncate">
                            {t.lastMessagePreview || describeGroupTypeLabel(t.type)}
                          </span>
                          {unread > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                              {unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT PANE: Conversation Window */}
          <main className="flex-1 flex flex-col min-w-0 bg-[#efeae2]/40">
            {!activeThread ? (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-500 p-8 text-center">
                <MessageSquare className="w-12 h-12 text-slate-300 mb-3" />
                <h3 className="text-sm font-bold text-slate-700">Select or start a conversation</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm">
                  Message teammates 1-to-1 or collaborate in Branch, Store, or All Company groups. Cross-company communication is blocked.
                </p>
              </div>
            ) : (
              <>
                {/* Conversation Header */}
                <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs shrink-0">
                      {activeThread.type === 'direct' ? (
                        threadDisplayName(activeThread).slice(0, 2).toUpperCase()
                      ) : (
                        <Users className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-900 truncate">
                        {threadDisplayName(activeThread)}
                      </h2>
                      <p className="text-[11px] text-slate-500 truncate">
                        {activeThread.type === 'direct'
                          ? isDirectUserOnline(activeThread)
                            ? '● Online'
                            : '○ Offline'
                          : `${describeGroupTypeLabel(activeThread.type)} • ${(activeThread.memberUserIds || []).length} members • ${
                              onlineUserIds.filter(uid =>
                                (activeThread.memberUserIds || []).some(mid => String(mid) === uid)
                              ).length
                            } online`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {showInChatSearch && (
                      <input
                        type="text"
                        data-testid="team-inchat-search"
                        value={inChatQuery}
                        onChange={e => setInChatQuery(e.target.value)}
                        placeholder="Find word in this chat..."
                        className="px-3 py-1 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 w-48"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowInChatSearch(s => !s);
                        if (showInChatSearch) setInChatQuery('');
                      }}
                      className={`p-2 rounded-lg border text-xs transition-colors ${
                        showInChatSearch
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                      title="Search messages in current chat"
                    >
                      <Search className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Messages Feed */}
                <div className="flex-1 overflow-y-auto p-5 space-y-3">
                  {activeThreadMessages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-500">
                      {teamNotice
                        ? 'Waiting, retrying...'
                        : inChatQuery.trim()
                        ? 'No messages match your search.'
                        : 'No messages yet. Say hello to your team!'}
                    </div>
                  ) : (
                    activeThreadMessages.map(msg => {
                      const isMine = sameId(msg.senderUserId, currentUser.id);
                      const canEdit = canEditTeamMessage(currentUser, msg);
                      const canDelete =
                        !msg.isDeleted &&
                        canDeleteTeamMessage({ user: currentUser, message: msg, stores, branches });
                      return (
                        <div
                          key={msg.id}
                          data-testid={`chat-msg-${msg.id}`}
                          className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            onTouchStart={() => {
                              longPressTimerRef.current = setTimeout(() => setOpenMenuMsgId(msg.id), 450);
                            }}
                            onTouchEnd={() => {
                              if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                            }}
                            className={`group relative max-w-[78%] rounded-2xl px-4 py-2.5 shadow-2xs ${
                              isMine
                                ? 'bg-emerald-700 text-white rounded-br-xs'
                                : 'bg-white text-slate-900 border border-slate-200 rounded-bl-xs'
                            }`}
                          >
                            {/* Sender Name + Action Trigger */}
                            <div className="flex items-center justify-between gap-4 mb-1">
                              <span
                                className={`text-[11px] font-bold ${
                                  isMine ? 'text-emerald-100' : 'text-emerald-700'
                                }`}
                              >
                                {isMine ? 'You' : msg.senderName}{' '}
                                <span className="font-normal opacity-75">• {msg.senderRole}</span>
                              </span>

                              {!msg.isDeleted && (
                                <button
                                  type="button"
                                  data-testid={`msg-menu-btn-${msg.id}`}
                                  onClick={() =>
                                    setOpenMenuMsgId(prev => (prev === msg.id ? null : msg.id))
                                  }
                                  className={`p-0.5 rounded opacity-70 group-hover:opacity-100 transition-opacity ${
                                    isMine ? 'hover:bg-emerald-600' : 'hover:bg-slate-100'
                                  }`}
                                  title="Message actions"
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            {/* Reply Quote */}
                            {msg.replyToMessageId && !msg.isDeleted && (
                              <div
                                className={`mb-2 px-2.5 py-1.5 rounded-lg border-l-2 text-[11px] ${
                                  isMine
                                    ? 'bg-emerald-800/70 border-emerald-300 text-emerald-100'
                                    : 'bg-slate-100 border-emerald-500 text-slate-700'
                                }`}
                              >
                                <div className="font-bold">{msg.replyToSenderName || 'Reply'}</div>
                                <div className="truncate opacity-85">{msg.replyToPreview}</div>
                              </div>
                            )}

                            {msg.forwardedFromMessageId && !msg.isDeleted && (
                              <div className="text-[10px] italic opacity-75 mb-1 flex items-center gap-1">
                                <Forward className="w-3 h-3" /> Forwarded
                              </div>
                            )}

                            {/* Body or Deleted Tombstone */}
                            {msg.isDeleted ? (
                              <p className="text-xs italic opacity-75">This message was deleted</p>
                            ) : (
                              <>
                                {msg.body && renderFormattedBody(msg.body)}
                                {renderAttachments(msg.attachments, isMine)}
                              </>
                            )}

                            {/* Footer Meta: Edited label + Timestamp + Read Receipts */}
                            <div
                              className={`mt-1.5 flex items-center justify-end gap-1.5 text-[10px] ${
                                isMine ? 'text-emerald-100/85' : 'text-slate-400'
                              }`}
                            >
                              {msg.editedAt && !msg.isDeleted && (
                                <span className="italic">Edited</span>
                              )}
                              {copiedId === msg.id && (
                                <span className="px-1.5 py-0.2 rounded bg-black/20 text-white">
                                  Copied
                                </span>
                              )}
                              <span className="tabular-nums">
                                {new Date(msg.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {!msg.isDeleted && renderReadTicks(msg)}
                            </div>

                            {/* Bubble Action Menu */}
                            {openMenuMsgId === msg.id && !msg.isDeleted && (
                              <div
                                className={`absolute z-30 top-7 ${
                                  isMine ? 'right-2' : 'left-2'
                                } w-40 rounded-lg bg-white text-slate-800 border border-slate-200 shadow-lg py-1 text-xs`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyingTo(msg);
                                    setOpenMenuMsgId(null);
                                  }}
                                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center gap-2"
                                >
                                  <Reply className="w-3.5 h-3.5 text-slate-500" /> Reply
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setForwardingMsg(msg);
                                    setOpenMenuMsgId(null);
                                  }}
                                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center gap-2"
                                >
                                  <Forward className="w-3.5 h-3.5 text-slate-500" /> Forward
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(msg)}
                                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center gap-2"
                                >
                                  <Copy className="w-3.5 h-3.5 text-slate-500" /> Copy
                                </button>
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsg(msg);
                                      setEditDraft(msg.body);
                                      setOpenMenuMsgId(null);
                                    }}
                                    className="w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center gap-2"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-indigo-600" /> Edit
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMessage(msg)}
                                    className="w-full px-3 py-1.5 text-left hover:bg-rose-50 text-rose-600 flex items-center gap-2"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" /> Delete
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Reply / Edit Banner */}
                {editingMsg && (
                  <form
                    onSubmit={handleSaveEdit}
                    className="px-4 py-2.5 bg-indigo-50 border-t border-indigo-200 flex items-center gap-2 shrink-0"
                  >
                    <Edit3 className="w-4 h-4 text-indigo-600 shrink-0" />
                    <input
                      type="text"
                      value={editDraft}
                      onChange={e => setEditDraft(e.target.value)}
                      className="flex-1 px-3 py-1.5 text-xs border border-indigo-300 rounded-lg bg-white"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                    >
                      Save Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMsg(null);
                        setEditDraft('');
                      }}
                      className="p-1.5 text-slate-500 hover:text-slate-800"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                )}

                {replyingTo && !editingMsg && (
                  <div className="px-4 py-2 bg-slate-100 border-t border-slate-200 flex items-center justify-between gap-2 text-xs shrink-0">
                    <div className="border-l-2 border-emerald-600 pl-2.5 min-w-0">
                      <div className="font-bold text-emerald-700">Replying to {replyingTo.senderName}</div>
                      <div className="text-slate-600 truncate">{replyingTo.body || '[Attachment]'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      className="text-slate-500 hover:text-slate-800"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Pending Attachments Preview */}
                {pendingAttachments.length > 0 && (
                  <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap gap-2 shrink-0">
                    {pendingAttachments.map(att => (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs"
                      >
                        <span className="font-medium text-slate-800 truncate max-w-[160px]">{att.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAttachments(prev => prev.filter(a => a.id !== att.id))
                          }
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Composer */}
                <form
                  onSubmit={handleSendTeamMessage}
                  className="p-3 bg-white border-t border-slate-200 space-y-2 shrink-0"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                    <button
                      type="button"
                      onClick={() => applyFormatSnippet('**', '**')}
                      className="px-2 py-1 rounded hover:bg-slate-100 border border-slate-200"
                      title="Bold (**text**)"
                    >
                      <Bold className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFormatSnippet('*', '*')}
                      className="px-2 py-1 rounded hover:bg-slate-100 border border-slate-200"
                      title="Italics (*text*)"
                    >
                      <Italic className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerText(prev => (prev ? `${prev}\n- ` : '- '))}
                      className="px-2 py-1 rounded hover:bg-slate-100 border border-slate-200"
                      title="Bullet list (- item)"
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                    <span className="h-4 w-px bg-slate-200 mx-1" />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,application/pdf"
                      multiple
                      className="hidden"
                      onChange={e => {
                        handleFileUpload(e.target.files, 'team');
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded hover:bg-slate-100 border border-slate-200 inline-flex items-center gap-1"
                    >
                      <Paperclip className="w-3.5 h-3.5" /> Image / PDF (≤10MB)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSearch('');
                        setShowProductPicker(true);
                      }}
                      className="px-2.5 py-1 rounded hover:bg-indigo-50 border border-slate-200 text-indigo-700 inline-flex items-center gap-1"
                    >
                      <Package className="w-3.5 h-3.5" /> Product Link
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSearch('');
                        setShowOrderPicker(true);
                      }}
                      className="px-2.5 py-1 rounded hover:bg-emerald-50 border border-slate-200 text-emerald-700 inline-flex items-center gap-1"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" /> Order Link
                    </button>
                  </div>

                  <div className="flex items-end gap-2">
                    <textarea
                      data-testid="team-chat-input"
                      rows={2}
                      value={composerText}
                      onChange={e => setComposerText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendTeamMessage();
                        }
                      }}
                      placeholder="Write a message (**bold**, *italic*, - bullet)..."
                      className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                    />
                    <button
                      type="submit"
                      data-testid="team-chat-send-btn"
                      disabled={sending || (!composerText.trim() && pendingAttachments.length === 0)}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <Send className="w-4 h-4" />
                      Send
                    </button>
                  </div>
                </form>
              </>
            )}
          </main>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SUPPORT CHAT WORKSPACE (COMPANY ADMIN <-> SUPER ADMIN ONLY)    */}
      {/* ===================================================================== */}
      {activeTab === 'support' && (
        <div className="flex-1 flex min-h-0 overflow-hidden" data-testid="support-chat-workspace">
          {!canSupport || supportDeniedError ? (
            <div className="flex-1 flex items-center justify-center p-8 text-center">
              <div className="max-w-md">
                <ShieldAlert className="w-12 h-12 text-rose-500 mx-auto mb-3" />
                <h3 className="text-lg font-bold text-slate-900">Access Denied</h3>
                <p className="text-xs text-slate-600 mt-1">
                  {supportDeniedError || 'Only Company Admins and Super Admins may access Support Chat.'}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Left Company Support Thread List (Super Admin sees all companies; Company Admin sees single canonical thread) */}
              <aside className="w-80 border-r border-slate-200 bg-slate-50/70 flex flex-col shrink-0">
                <div className="p-3 border-b border-slate-200 bg-white space-y-2">
                  <div className="text-xs font-bold text-slate-800 flex items-center justify-between">
                    <span>{isSuperAdmin ? 'All Company Support Threads' : 'Official TradeCore Support'}</span>
                    <span className="text-[11px] font-normal text-slate-500">{visibleSupportThreads.length}</span>
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={supportQuery}
                      onChange={e => setSupportQuery(e.target.value)}
                      placeholder="Filter company or admin..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                  {visibleSupportThreads.map(st => {
                    const isSelected = activeSupportThread?.id === st.id;
                    const unread = isSuperAdmin ? st.unreadForSuperAdmin : st.unreadForCompanyAdmin;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        data-testid={`support-thread-${st.companyId}`}
                        onClick={() => setSelectedSupportThreadId(st.id)}
                        className={`w-full text-left px-3.5 py-3 transition-colors ${
                          isSelected ? 'bg-indigo-50 border-r-2 border-indigo-600' : 'hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">{st.companyName}</span>
                          <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                            {st.lastMessageAt
                              ? new Date(st.lastMessageAt).toLocaleDateString()
                              : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-indigo-700 font-medium truncate mt-0.5">
                          Admin: {st.companyAdminName}
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="text-[11px] text-slate-500 truncate">
                            {st.lastMessagePreview || 'Canonical support channel'}
                          </span>
                          {unread > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-bold shrink-0">
                              {unread}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Right Canonical Support Thread View */}
              <main className="flex-1 flex flex-col min-w-0 bg-slate-50/40">
                {activeSupportThread ? (
                  <>
                    <div className="px-5 py-3 bg-white border-b border-slate-200 flex items-center justify-between shrink-0">
                      <div>
                        <h2 className="text-sm font-bold text-slate-900">
                          {activeSupportThread.companyName} — Support Channel
                        </h2>
                        <p className="text-[11px] text-slate-500">
                          Single Canonical Thread ({activeSupportThread.id}) • Admin: {activeSupportThread.companyAdminName}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-semibold">
                        Direct Super Admin Line
                      </span>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5 space-y-3">
                      {activeSupportMessages.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-500">
                          {supportNotice ||
                            'Send a support question, screenshot, or Order ID directly to TradeCore Platform Administration.'}
                        </div>
                      ) : (
                        activeSupportMessages.map(m => {
                          const isMine = sameId(m.senderUserId, currentUser.id);
                          return (
                            <div
                              key={m.id}
                              className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                            >
                              <div
                                className={`max-w-[78%] rounded-2xl px-4 py-2.5 shadow-2xs ${
                                  isMine
                                    ? 'bg-indigo-600 text-white rounded-br-xs'
                                    : 'bg-white text-slate-900 border border-slate-200 rounded-bl-xs'
                                }`}
                              >
                                <div className="text-[11px] font-bold mb-1 opacity-90">
                                  {m.senderName} • {m.senderRole}
                                </div>
                                {m.orderRef && (
                                  <div
                                    className={`mb-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                                      isMine
                                        ? 'bg-indigo-700 text-indigo-100'
                                        : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                    }`}
                                  >
                                    <ShoppingBag className="w-3 h-3" /> Order ID: {m.orderRef}
                                  </div>
                                )}
                                {m.body && renderFormattedBody(m.body)}
                                {renderAttachments(m.attachments, isMine)}
                                <div className="mt-1.5 text-right text-[10px] opacity-75 tabular-nums">
                                  {new Date(m.createdAt).toLocaleString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                      <div ref={messagesEndRef} />
                    </div>

                    {supportAttachments.length > 0 && (
                      <div className="px-4 py-2 bg-slate-100 border-t border-slate-200 flex flex-wrap gap-2 shrink-0">
                        {supportAttachments.map(att => (
                          <div
                            key={att.id}
                            className="inline-flex items-center gap-2 px-2.5 py-1 rounded bg-white border border-slate-200 text-xs"
                          >
                            <span className="truncate max-w-[160px]">{att.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setSupportAttachments(prev => prev.filter(a => a.id !== att.id))
                              }
                            >
                              <X className="w-3.5 h-3.5 text-slate-500" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <form
                      onSubmit={handleSendSupportMessage}
                      className="p-3 bg-white border-t border-slate-200 space-y-2 shrink-0"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={supportOrderRef}
                          onChange={e => setSupportOrderRef(e.target.value)}
                          placeholder="Optional Order ID (e.g. SO-2026-1013)"
                          className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50 w-64"
                        />
                        <input
                          ref={supportFileInputRef}
                          type="file"
                          accept="image/*,application/pdf"
                          className="hidden"
                          onChange={e => {
                            handleFileUpload(e.target.files, 'support');
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => supportFileInputRef.current?.click()}
                          className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-indigo-600" /> Attach Screenshot / PDF
                        </button>
                      </div>
                      <div className="flex items-end gap-2">
                        <textarea
                          rows={2}
                          data-testid="support-chat-input"
                          value={supportBody}
                          onChange={e => setSupportBody(e.target.value)}
                          placeholder="Describe your question or issue for Platform Support..."
                          className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                        />
                        <button
                          type="submit"
                          data-testid="support-chat-send-btn"
                          disabled={sending}
                          className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Send className="w-4 h-4" /> Send
                        </button>
                      </div>
                    </form>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                    No support thread selected.
                  </div>
                )}
              </main>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODALS: NEW DM / NEW GROUP / FORWARD / PRODUCT & ORDER LINK PICKERS   */}
      {/* ===================================================================== */}
      {showDmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3 animate-fade-in-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Start 1-to-1 Chat ({activeCompanyName})</h3>
              <button type="button" onClick={() => setShowDmModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500">Only teammates inside {activeCompanyName} are shown.</p>
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {sameCompanyUsers.filter(u => !sameId(u.id, currentUser.id)).map(u => (
                <button
                  key={String(u.id)}
                  type="button"
                  onClick={() => handleStartDm(u)}
                  className="w-full px-3 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{u.name}</div>
                    <div className="text-[11px] text-slate-500">@{u.username} • {u.role}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      onlineUserIds.includes(String(u.id))
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {onlineUserIds.includes(String(u.id)) ? 'Online' : 'Offline'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {showGroupModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateGroup}
            className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg p-5 space-y-3 animate-fade-in-slide-up"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Create Team Group ({activeCompanyName})</h3>
              <button type="button" onClick={() => setShowGroupModal(false)}><X className="w-4 h-4" /></button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Group Type</label>
                <select
                  value={groupType}
                  onChange={e => setGroupType(e.target.value as TeamChatThreadType)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="custom_group">Custom Group</option>
                  <option value="branch_group">Branch Group</option>
                  <option value="store_group">Store Group</option>
                  <option value="company_group">All Company Group</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Group Name</label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={e => setGroupName(e.target.value)}
                  placeholder="e.g. DSM Warehouse Dispatch"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {groupType === 'branch_group' && (
              <div className="text-xs">
                <label className="block font-semibold text-slate-700 mb-1">Select Branch</label>
                <select
                  value={groupBranchId}
                  onChange={e => setGroupBranchId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Choose Branch --</option>
                  {branches
                    .filter(b => !b.isDeleted && sameId(b.companyId, resolvedCompanyId))
                    .map(b => (
                      <option key={String(b.id)} value={String(b.id)}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {groupType === 'store_group' && (
              <div className="text-xs">
                <label className="block font-semibold text-slate-700 mb-1">Select Store</label>
                <select
                  value={groupStoreId}
                  onChange={e => setGroupStoreId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Choose Store --</option>
                  {stores
                    .filter(
                      s =>
                        !s.isDeleted &&
                        (sameId((s as any).companyId ?? (s as any).company_id, resolvedCompanyId) ||
                          branches.some(b => sameId(b.id, s.branchId) && sameId(b.companyId, resolvedCompanyId)))
                    )
                    .map(s => (
                      <option key={String(s.id)} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {groupType === 'custom_group' && (
              <div className="text-xs">
                <label className="block font-semibold text-slate-700 mb-1">
                  Members & Group Admins (Same Company Only)
                </label>
                <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {sameCompanyUsers
                    .filter(u => !sameId(u.id, currentUser.id))
                    .map(u => {
                      const uid = String(u.id);
                      const checked = groupMembers.includes(uid);
                      const isAdmin = groupAdmins.includes(uid);
                      return (
                        <div key={uid} className="px-3 py-2 flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e => {
                                if (e.target.checked) setGroupMembers(prev => [...prev, uid]);
                                else {
                                  setGroupMembers(prev => prev.filter(x => x !== uid));
                                  setGroupAdmins(prev => prev.filter(x => x !== uid));
                                }
                              }}
                            />
                            <span className="font-medium text-slate-800">{u.name}</span>
                            <span className="text-[10px] text-slate-500">({u.role})</span>
                          </label>
                          {checked && (
                            <label className="inline-flex items-center gap-1 text-[11px] text-indigo-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isAdmin}
                                onChange={e => {
                                  if (e.target.checked) setGroupAdmins(prev => [...prev, uid]);
                                  else setGroupAdmins(prev => prev.filter(x => x !== uid));
                                }}
                              />
                              Group Admin
                            </label>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowGroupModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                Create Group
              </button>
            </div>
          </form>
        </div>
      )}

      {forwardingMsg && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3 animate-fade-in-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Forward Message (Same Company Only)</h3>
              <button type="button" onClick={() => setForwardingMsg(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {companyThreads.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleForwardToThread(t)}
                  className="w-full px-3 py-2.5 text-left hover:bg-emerald-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-800">{threadDisplayName(t)}</span>
                  <span className="text-[11px] text-emerald-700 font-semibold">Send →</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {showProductPicker && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3 animate-fade-in-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Attach Product Link</h3>
              <button type="button" onClick={() => setShowProductPicker(false)}><X className="w-4 h-4" /></button>
            </div>
            <input
              type="text"
              value={pickerSearch}
              onChange={e => setPickerSearch(e.target.value)}
              placeholder="Search product name or SKU..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {companyProducts
                .filter(p => {
                  const q = pickerSearch.trim().toLowerCase();
                  return !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
                })
                .slice(0, 25)
                .map(p => (
                  <button
                    key={String(p.id)}
                    type="button"
                    onClick={() => {
                      setPendingAttachments(prev => [
                        ...prev,
                        {
                          id: `prod_${p.id}_${Date.now()}`,
                          kind: 'product',
                          name: p.name,
                          productId: p.id,
                          productCode: p.code,
                          productPrice: p.retailPrice,
                        },
                      ]);
                      setShowProductPicker(false);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-indigo-50 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-800">{p.name}</div>
                      <div className="text-[11px] text-slate-500">{p.code}</div>
                    </div>
                    <span className="font-bold text-indigo-700 tabular-nums">
                      {baseCurrencySymbol}{p.retailPrice.toLocaleString()}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {showOrderPicker && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3 animate-fade-in-slide-up">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Attach Sales Order Link</h3>
              <button type="button" onClick={() => setShowOrderPicker(false)}><X className="w-4 h-4" /></button>
            </div>
            <input
              type="text"
              value={pickerSearch}
              onChange={e => setPickerSearch(e.target.value)}
              placeholder="Search order # (e.g. SO-2026)..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {companyOrders
                .filter(o => {
                  const q = pickerSearch.trim().toLowerCase();
                  return !q || o.soNumber.toLowerCase().includes(q) || String(o.date).toLowerCase().includes(q);
                })
                .slice(0, 25)
                .map(o => (
                  <button
                    key={String(o.id)}
                    type="button"
                    onClick={() => {
                      setPendingAttachments(prev => [
                        ...prev,
                        {
                          id: `ord_${o.id}_${Date.now()}`,
                          kind: 'order',
                          name: o.soNumber,
                          orderId: o.id,
                          orderNumber: o.soNumber,
                          orderTotal: o.total,
                        },
                      ]);
                      setShowOrderPicker(false);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-emerald-50 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-800">{o.soNumber}</div>
                      <div className="text-[11px] text-slate-500">{o.date} • {o.status}</div>
                    </div>
                    <span className="font-bold text-emerald-700 tabular-nums">
                      {baseCurrencySymbol}{o.total.toLocaleString()}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default TeamChatPanel;
