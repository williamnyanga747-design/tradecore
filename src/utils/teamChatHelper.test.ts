import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRateLimitCacheState,
  canAccessSupportChat,
  canDeleteTeamMessage,
  canEditTeamMessage,
  canForwardMessageToThread,
  getOrCreateCanonicalSupportThread,
  parseSafeChatFormatting,
  searchTeamMessagesPlainText,
  validateChatAttachment,
  validateGroupCreationMembers
} from './teamChatHelper';
import { Store, SupportChatThread, TeamChatMessage, TeamChatThread, User } from '../types';

const companyAAdmin: User = {
  id: 1, username: 'adminA', role: 'Admin', name: 'Alpha Admin', email: 'a@co1.com',
  companyId: 1, branchId: null, storeId: null, firstLogin: false, status: 'Active'
};
const companyABranchAdmin: User = {
  id: 10, username: 'branchA', role: 'Branch Administrator', name: 'DSM Branch Admin', email: 'ba@co1.com',
  companyId: 1, branchId: 1, storeId: null, firstLogin: false, status: 'Active'
};
const companyARetailer: User = {
  id: 2, username: 'retailerA', role: 'Retailer', name: 'Sarah', email: 'r@co1.com',
  companyId: 1, branchId: 1, storeId: 1, firstLogin: false, status: 'Active'
};
const companyAOtherBranchUser: User = {
  id: 3, username: 'wholesalerA2', role: 'Wholesaler', name: 'Mike', email: 'w@co1.com',
  companyId: 1, branchId: 2, storeId: 2, firstLogin: false, status: 'Active'
};
const companyBAdmin: User = {
  id: 20, username: 'adminB', role: 'Admin', name: 'Beta Admin', email: 'b@co2.com',
  companyId: 2, branchId: null, storeId: null, firstLogin: false, status: 'Active'
};
const superAdmin: User = {
  id: 4, username: 'root_mandate', role: 'Super Admin', name: 'Root', email: 'root@t.com',
  companyId: null, branchId: null, storeId: null, firstLogin: false, status: 'Active', isRoot: true
};

const stores: Store[] = [
  { id: 1, branchId: 1, companyId: 1, name: 'Store 1' },
  { id: 2, branchId: 2, companyId: 1, name: 'Store 2' }
];

test('Team Chat company isolation blocks cross-company group creation and forwarding', () => {
  const badGroup = validateGroupCreationMembers({
    creator: companyAAdmin,
    memberUsers: [companyARetailer, companyBAdmin],
    companyId: 1
  });
  assert.equal(badGroup.ok, false);

  const okGroup = validateGroupCreationMembers({
    creator: companyAAdmin,
    memberUsers: [companyARetailer, companyAOtherBranchUser],
    companyId: 1
  });
  assert.equal(okGroup.ok, true);
  assert.equal(okGroup.validMemberIds.length, 3);

  const coBThread: TeamChatThread = {
    id: 'grp_b', companyId: 2, type: 'company_group', name: 'Beta All',
    memberUserIds: [20], adminUserIds: [20], createdByUserId: 20, createdAt: '2026-11-30T00:00:00Z'
  };
  assert.equal(canForwardMessageToThread(companyAAdmin, coBThread), false);
});

test('Team Chat deletion permissions follow Company Admin / Branch Admin / Own User scoping with no time limit', () => {
  const msgInBranch1: TeamChatMessage = {
    id: 'm1', threadId: 't1', companyId: 1, branchId: 1, storeId: 1,
    senderUserId: 2, senderName: 'Sarah', senderRole: 'Retailer',
    body: 'Old message from months ago', createdAt: '2026-01-01T00:00:00Z'
  };
  const msgInBranch2: TeamChatMessage = {
    id: 'm2', threadId: 't1', companyId: 1, branchId: 2, storeId: 2,
    senderUserId: 3, senderName: 'Mike', senderRole: 'Wholesaler',
    body: 'Branch 2 msg', createdAt: '2026-01-01T00:00:00Z'
  };

  assert.equal(canDeleteTeamMessage({ user: companyAAdmin, message: msgInBranch2, stores }), true);
  assert.equal(canDeleteTeamMessage({ user: companyBAdmin, message: msgInBranch1, stores }), false);
  assert.equal(canDeleteTeamMessage({ user: companyABranchAdmin, message: msgInBranch1, stores }), true);
  assert.equal(canDeleteTeamMessage({ user: companyABranchAdmin, message: msgInBranch2, stores }), false);
  assert.equal(canDeleteTeamMessage({ user: companyARetailer, message: msgInBranch1, stores }), true);
  assert.equal(canDeleteTeamMessage({ user: companyARetailer, message: msgInBranch2, stores }), false);
  assert.equal(canEditTeamMessage(companyARetailer, msgInBranch1), true);
  assert.equal(canEditTeamMessage(companyAAdmin, msgInBranch1), false);
});

test('Plain-text search (no regex) and safe AST formatting without HTML injection', () => {
  const msgs: TeamChatMessage[] = [
    {
      id: 'm1', threadId: 't1', companyId: 1, senderUserId: 2, senderName: 'Sarah', senderRole: 'Retailer',
      body: 'Price (special) [item] *urgent*', createdAt: '2026-11-30T10:00:00Z'
    },
    {
      id: 'm2', threadId: 't1', companyId: 1, senderUserId: 1, senderName: 'Alpha Admin', senderRole: 'Admin',
      body: 'Confirmed shipment', createdAt: '2026-11-30T10:01:00Z', isDeleted: true
    }
  ];

  // Regex metacharacters in search query do NOT throw and match literally
  const hits = searchTeamMessagesPlainText(msgs, '[item]');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'm1');
  assert.equal(searchTeamMessagesPlainText(msgs, 'Confirmed').length, 0); // deleted excluded

  const blocks = parseSafeChatFormatting('**Urgent** *Order*\n- <script>alert(1)</script> item');
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].kind, 'paragraph');
  assert.equal(blocks[0].spans[0].bold, true);
  assert.equal(blocks[0].spans[0].text, 'Urgent');
  assert.equal(blocks[0].spans[2].italic, true);
  assert.equal(blocks[1].kind, 'bullet');
  assert.equal(blocks[1].spans[0].text, '<script>alert(1)</script> item');
});

test('Attachment size limit (10MB) and 429 cache preservation', () => {
  assert.equal(validateChatAttachment({ kind: 'pdf', mimeType: 'application/pdf', sizeBytes: 11 * 1024 * 1024 }).ok, false);
  assert.equal(validateChatAttachment({ kind: 'image', mimeType: 'image/png', sizeBytes: 1024 }).ok, true);
  assert.equal(validateChatAttachment({ kind: 'order', orderNumber: 'SO-1' }).ok, true);

  const cached = [{ id: 'm1' }];
  const res = applyRateLimitCacheState(cached, 429);
  assert.equal(res.rateLimited, true);
  assert.equal(res.notice, 'Waiting, retrying...');
  assert.equal(res.items.length, 1);
});

test('Support Chat role restriction & single canonical thread per company', () => {
  assert.equal(canAccessSupportChat(companyAAdmin), true);
  assert.equal(canAccessSupportChat(superAdmin), true);
  assert.equal(canAccessSupportChat(companyABranchAdmin), false);
  assert.equal(canAccessSupportChat(companyARetailer), false);
  assert.equal(canAccessSupportChat(companyAOtherBranchUser), false);
  assert.equal(canAccessSupportChat({ ...companyARetailer, role: 'Store Admin' }), false);
  assert.equal(canAccessSupportChat({ ...companyARetailer, role: 'Agent' }), false);

  let threads: SupportChatThread[] = [];
  const first = getOrCreateCanonicalSupportThread({
    threads,
    companyId: 1,
    companyName: 'Alpha Global Retail Corp',
    companyAdminUserId: 1,
    companyAdminName: 'Alpha Admin'
  });
  threads = first.threads;
  assert.equal(first.created, true);
  assert.equal(first.thread.id, 'support_co_1');

  const second = getOrCreateCanonicalSupportThread({
    threads,
    companyId: 1,
    companyName: 'Alpha Global Retail Corp',
    companyAdminUserId: 1,
    companyAdminName: 'Alpha Admin'
  });
  assert.equal(second.created, false);
  assert.equal(second.threads.length, 1);
});
