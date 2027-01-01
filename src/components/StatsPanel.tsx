import type { Staff } from '../lib/types';
import { CLINICS, CLINIC_NAME } from '../lib/types';
import { employmentOn, type PersonStats } from '../lib/schedule';
import type { AppSettings } from '../lib/settings';

interface Props {
  staff: Staff[];
  stats: Map<string, PersonStats>;
  firstDate: string;
  settings: AppSettings;
}

export function StatsPanel(p: Props) {
  const cols = ['總診', '早', '午', '晚', '兩頭班', '週六', '跨院天', '休息日', '特休', '請假'];
  const pick = (s: PersonStats) => [s.sessions, s.am, s.pm, s.ev, s.twoEnds, s.saturdays, s.crossDays, s.restDays, s.annual, s.leave];
  return (
    <table class="list stats">
      <thead>
        <tr>
          <th>人員</th>
          <th>身分</th>
          {cols.map((c) => (
            <th key={c}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {CLINICS.map((clinic) => {
          const rows = p.staff.filter((s) => s.is_active && s.home_clinic === clinic).sort((a, b) => a.sort_order - b.sort_order);
          const ft = rows.filter((s) => employmentOn(s, p.firstDate) === 'fulltime' && s.job_type !== 'supervisor');
          const avg = (f: (s: PersonStats) => number) => (ft.length ? (ft.reduce((acc, s) => acc + f(p.stats.get(s.id)!), 0) / ft.length).toFixed(1) : '-');
          return (
            <>
              <tr key={clinic + '-h'}>
                <td colSpan={cols.length + 2} style={{ background: '#fafafa', fontWeight: 600 }}>
                  {CLINIC_NAME[clinic]}
                </td>
              </tr>
              {rows.map((s) => {
                const st = p.stats.get(s.id)!;
                const emp = employmentOn(s, p.firstDate);
                const ideal = s.parttime_ideal_sessions;
                const out = emp === 'parttime' && ideal ? st.sessions < ideal - p.settings.parttimeFlex || st.sessions > ideal + p.settings.parttimeFlex : false;
                return (
                  <tr key={s.id}>
                    <td>
                      <span class="swatch" style={{ background: s.color || 'transparent', marginRight: 6 }} />
                      {s.short_name}
                    </td>
                    <td class="muted small">{s.job_type === 'supervisor' ? '主管' : emp === 'parttime' ? `兼職 ${ideal ?? '?'}±${p.settings.parttimeFlex}` : '正職'}</td>
                    {pick(st).map((v, i) => (
                      <td key={i} style={i === 0 && out ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>
                        {v || ''}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {ft.length > 1 && (
                <tr key={clinic + '-avg'} class="avg">
                  <td>正職平均</td>
                  <td />
                  <td>{avg((s) => s.sessions)}</td>
                  <td>{avg((s) => s.am)}</td>
                  <td>{avg((s) => s.pm)}</td>
                  <td>{avg((s) => s.ev)}</td>
                  <td>{avg((s) => s.twoEnds)}</td>
                  <td>{avg((s) => s.saturdays)}</td>
                  <td>{avg((s) => s.crossDays)}</td>
                  <td>{avg((s) => s.restDays)}</td>
                  <td />
                  <td />
                </tr>
              )}
            </>
          );
        })}
      </tbody>
    </table>
  );
}
