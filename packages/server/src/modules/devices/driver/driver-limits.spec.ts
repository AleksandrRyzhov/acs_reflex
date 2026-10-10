import { describe, expect, it } from 'bun:test';
import { driverLimits } from './driver-limits';

const RECON = {
  templateNoFirst: 3,
  templateNoLast: 128,
  employeeNoMaxLength: 32,
  userSearchPageSize: 30,
  userDeleteBatchSize: 30,
};

describe('driverLimits', () => {
  it('лимиты F-KD-3323PMC из device_capabilities', () => {
    expect(driverLimits(RECON)).toEqual({ limits: RECON });
  });

  it('лимит, который терминал не сообщил, не угадывается — список недостающего', () => {
    expect(
      driverLimits({ ...RECON, templateNoLast: null, userSearchPageSize: null, userDeleteBatchSize: null, employeeNoMaxLength: null }),
    ).toEqual({
      limits: null,
      missing: [
        'UserRightPlanTemplate.templateNo',
        'UserInfo.employeeNo',
        'UserInfo.UserInfoSearchCond.maxResults',
        'UserInfo.UserInfoDelCond.EmployeeNoList',
      ],
    });
  });
});
