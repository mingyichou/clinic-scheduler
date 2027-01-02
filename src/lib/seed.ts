import type { Clinic, Staff } from './types';
import type { TaskRule } from './settings';
import { nowIso } from './dates';

/**
 * 注意：真實員工姓名不寫在程式碼裡（repo 公開）。
 * 正式名單請用「人員」頁的「匯入資料檔」載入私密 JSON；這裡只有離線預覽用的虛構示範名單。
 */

export const STAFF_COLORS = [
  '#FFCCFF',
  '#CCFFCC',
  '#FFFFAA',
  '#CCE5FF',
  '#FFE5CC',
  '#FFD9EC',
  '#D9F2D9',
  '#FFF2B3',
  '#E0E0E0',
  '#D6E4FF',
  '#FFD6D6',
  '#E2D6FF',
];

export type StaffInput = Partial<Staff> & Pick<Staff, 'name' | 'short_name' | 'home_clinic' | 'job_type'>;

/** 建立人員物件：未給的欄位補預設值 */
export function makeStaff(p: StaffInput, i = 0): Staff {
  return {
    id: crypto.randomUUID(),
    employment: [{ type: 'fulltime', from: '2000-01-01' }],
    hire_date: null,
    leave_date: null,
    can_cross_clinic: true,
    auto_schedule: p.job_type !== 'supervisor',
    parttime_ideal_sessions: null,
    training_from: null,
    training_to: null,
    color: STAFF_COLORS[i % STAFF_COLORS.length],
    availability: { allowed: null, max_per_day: null, note: '' },
    is_active: true,
    sort_order: (i + 1) * 10,
    note: null,
    updated_at: nowIso(),
    ...p,
  };
}

/** 離線預覽用示範名單（虛構姓名，與真實員工無關） */
export function demoStaff(): Staff[] {
  const rows: StaffInput[] = [
    { name: '方曉琪', short_name: '曉琪', home_clinic: 'ZF', job_type: 'supervisor', color: '#E0E0E0', hire_date: '2018-03-01', note: '示範：兩院主管，缺人時手動補' },
    { name: '王心怡', short_name: '心怡', home_clinic: 'ZF', job_type: 'assistant', color: '#FFCCFF', hire_date: '2021-06-01' },
    { name: '李佳穎', short_name: '佳穎', home_clinic: 'ZF', job_type: 'assistant', color: '#CCFFCC', hire_date: '2022-09-15' },
    {
      name: '林淑芬',
      short_name: '淑芬',
      home_clinic: 'ZF',
      job_type: 'nurse',
      color: '#FFFFAA',
      hire_date: '2024-02-01',
      employment: [
        { type: 'parttime', from: '2024-02-01' },
        { type: 'fulltime', from: '2027-01-01' },
      ],
      note: '示範：兼職轉正職',
    },
    {
      name: '張雅婷',
      short_name: '雅婷',
      home_clinic: 'ZF',
      job_type: 'assistant',
      color: '',
      hire_date: '2023-05-01',
      employment: [{ type: 'parttime', from: '2023-05-01' }],
      parttime_ideal_sessions: 10,
      can_cross_clinic: false,
      // 示範：只上週一～五晚診與週六，一天一診
      availability: { allowed: ['1|EV', '2|EV', '3|EV', '4|EV', '5|EV', '6|AM', '6|PM', '6|EV'], max_per_day: 1, note: '示範：只上晚診與週六，一天一診' },
    },
    {
      name: '鄭怡君',
      short_name: '怡君',
      home_clinic: 'ZF',
      job_type: 'assistant',
      color: '',
      hire_date: '2025-01-10',
      employment: [{ type: 'parttime', from: '2025-01-10' }],
      parttime_ideal_sessions: 8,
      can_cross_clinic: false,
      // 示範：只上週一～五早診與週六，一天一診
      availability: { allowed: ['1|AM', '2|AM', '3|AM', '4|AM', '5|AM', '6|AM', '6|PM', '6|EV'], max_per_day: 1, note: '示範：只上早診與週六，一天一診' },
    },
    { name: '陳美玲', short_name: '美玲', home_clinic: 'ZP', job_type: 'nurse', color: '#FFD9EC', hire_date: '2020-11-01' },
    { name: '黃秀娟', short_name: '秀娟', home_clinic: 'ZP', job_type: 'nurse', color: '#D9F2D9', hire_date: '2022-01-03' },
    { name: '吳佩珊', short_name: '佩珊', home_clinic: 'ZP', job_type: 'nurse', color: '#FFF2B3', hire_date: '2023-08-01', note: '示範：常支援澤豐' },
  ];
  return rows.map((r, i) => makeStaff(r, i));
}

/** 離線預覽用任務診規則（對應示範名單） */
export function demoTaskRules(): Record<Clinic, TaskRule[]> {
  return {
    ZF: [
      { id: 'zf-admin', task: 'admin', assignees: ['佳穎', '淑芬'], frequency: 'per_session', prefer: [], zhou: 'special', weekSplit: { firstWeeks: 3, first: '佳穎', rest: '淑芬' }, enabled: true },
      { id: 'zf-phone', task: 'phone', assignees: ['心怡'], frequency: 'weekly', prefer: [{ weekday: 2, shift: 'EV' }, { weekday: 4, shift: 'EV' }, { weekday: 1, shift: 'EV' }], zhou: null, weekSplit: null, enabled: true },
      { id: 'zf-inv-tcm', task: 'inv_tcm', assignees: ['心怡', '佳穎'], frequency: 'biweekly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 5, shift: 'EV' }], zhou: null, weekSplit: null, enabled: true },
      { id: 'zf-inv-supply', task: 'inv_supply', assignees: ['淑芬'], frequency: 'monthly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 5, shift: 'AM' }], zhou: null, weekSplit: null, enabled: true },
    ],
    ZP: [
      { id: 'zp-admin', task: 'admin', assignees: ['秀娟'], frequency: 'weekly', prefer: [{ weekday: 4, shift: 'AM' }, { weekday: 1, shift: 'PM' }, { weekday: 5, shift: 'PM' }], zhou: 'any', weekSplit: null, enabled: true },
      { id: 'zp-phone', task: 'phone', assignees: ['美玲'], frequency: 'weekly', prefer: [{ weekday: 6, shift: 'PM' }, { weekday: 2, shift: 'PM' }], zhou: null, weekSplit: null, enabled: true },
      { id: 'zp-inv-tcm', task: 'inv_tcm', assignees: ['秀娟'], frequency: 'biweekly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 5, shift: 'PM' }], zhou: null, weekSplit: null, enabled: true },
      { id: 'zp-inv-supply', task: 'inv_supply', assignees: ['美玲'], frequency: 'monthly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 2, shift: 'PM' }], zhou: null, weekSplit: null, enabled: true },
    ],
  };
}
