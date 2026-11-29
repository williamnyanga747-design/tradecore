import test from 'node:test';
import assert from 'node:assert/strict';
import { hashSupervisorPin, verifySupervisorPinValue, verifyCompanySupervisorPin } from './pinOverrideHelper';
import { Settings, User } from '../types';

test('Supervisor PIN hashes and verifies cleanly without plaintext', () => {
  const hashed = hashSupervisorPin('4829');
  assert.notEqual(hashed, '4829');
  assert.equal(hashed.startsWith('sha256$'), true);
  assert.equal(verifySupervisorPinValue('4829', hashed), true);
  assert.equal(verifySupervisorPinValue('9999', hashed), false);
});

test('verifyCompanySupervisorPin scopes approvers by company, branch, and store', () => {
  const users = [
    {
      id: 1,
      name: 'Alpha Store1 Mgr',
      username: 'mgr1',
      role: 'Store Admin',
      status: 'Active',
      companyId: 1,
      assignedStoreIds: [101],
      managerPin: hashSupervisorPin('1234')
    },
    {
      id: 2,
      name: 'Beta Admin',
      username: 'badmin',
      role: 'Admin',
      status: 'Active',
      companyId: 2,
      managerPin: hashSupervisorPin('5678')
    }
  ] as unknown as User[];

  // Store 101 manager authorizes Store 101 discount
  const ok1 = verifyCompanySupervisorPin({
    pin: '1234',
    companyId: 1,
    storeId: 101,
    users,
    requiredCapability: 'discount'
  });
  assert.equal(ok1.authorized, true);
  assert.equal(ok1.approverName, 'Alpha Store1 Mgr');

  // Store 101 manager cannot authorize Store 102
  const deniedStore = verifyCompanySupervisorPin({
    pin: '1234',
    companyId: 1,
    storeId: 102,
    users,
    requiredCapability: 'discount'
  });
  assert.equal(deniedStore.authorized, false);

  // Beta Admin cannot authorize Alpha company
  const deniedTenant = verifyCompanySupervisorPin({
    pin: '5678',
    companyId: 1,
    storeId: 101,
    users,
    requiredCapability: 'discount'
  });
  assert.equal(deniedTenant.authorized, false);

  // Store Manager without canOverrideCreditLimit cannot override credit limit
  const deniedCredit = verifyCompanySupervisorPin({
    pin: '1234',
    companyId: 1,
    storeId: 101,
    users,
    requiredCapability: 'credit'
  });
  assert.equal(deniedCredit.authorized, false);

  // Fallback company PIN works for Alpha
  const settings = {
    supervisorPinByCompany: {
      1: hashSupervisorPin('7788')
    }
  } as unknown as Settings;

  const fallbackOk = verifyCompanySupervisorPin({
    pin: '7788',
    companyId: 1,
    storeId: 102,
    users,
    settings,
    requiredCapability: 'credit'
  });
  assert.equal(fallbackOk.authorized, true);
});
