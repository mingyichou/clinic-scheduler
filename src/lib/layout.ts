import type { Clinic, Position, Shift } from './types';
import { SHIFTS } from './types';

export interface ColumnDef {
  clinic: Clinic;
  shift: Shift;
  position: Position;
  label: string;
}

/** 與 @診所助理班表116.xlsx 相同的欄位順序 */
export const LAYOUT: Record<Clinic, Record<Shift, { position: Position; label: string }[]>> = {
  ZF: {
    AM: [
      { position: 'pharmacy', label: '藥局' },
      { position: 'counter', label: '櫃台' },
      { position: 'floor', label: '外場' },
      { position: 'admin', label: '行政' },
    ],
    PM: [
      { position: 'pharmacy', label: '藥局' },
      { position: 'counter', label: '櫃台' },
      { position: 'floor', label: '外場' },
      { position: 'room2', label: '2診' },
      { position: 'admin', label: '行政' },
    ],
    EV: [
      { position: 'pharmacy', label: '藥局' },
      { position: 'counter', label: '櫃台' },
      { position: 'floor', label: '外場' },
      { position: 'room2', label: '2診' },
      { position: 'admin', label: '行政' },
    ],
  },
  ZP: {
    AM: [
      { position: 'pharmacy', label: '藥/櫃台' },
      { position: 'counter', label: '櫃台' },
      { position: 'floor', label: '外場' },
      { position: 'admin', label: '行政' },
    ],
    PM: [
      { position: 'pharmacy', label: '藥/櫃台' },
      { position: 'counter', label: '櫃台' },
      { position: 'floor', label: '外場' },
      { position: 'admin', label: '行政' },
    ],
    EV: [
      { position: 'pharmacy', label: '藥局' },
      { position: 'counter', label: '櫃台' },
      { position: 'floor', label: '外場' },
      { position: 'admin', label: '行政' },
    ],
  },
};

export function clinicColumns(clinic: Clinic): ColumnDef[] {
  const out: ColumnDef[] = [];
  for (const shift of SHIFTS) {
    for (const c of LAYOUT[clinic][shift]) out.push({ clinic, shift, position: c.position, label: c.label });
  }
  return out;
}

export function shiftColumnCount(clinic: Clinic, shift: Shift): number {
  return LAYOUT[clinic][shift].length;
}
