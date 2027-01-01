import { auth, isEditor, isOwner, logout } from './lib/auth';
import { useStore } from './lib/store';
import { sync, syncNow } from './lib/sync';
import { useHashRoute } from './lib/hooks';
import { Toasts } from './components/ui';
import { LoginPage } from './pages/Login';
import { ScheduleEditor } from './pages/ScheduleEditor';
import { StaffPage } from './pages/Staff';
import { TimetablePage } from './pages/Timetable';
import { AccountsPage } from './pages/Accounts';
import { SettingsPage } from './pages/Settings';
import { fmtDateTime } from './lib/dates';
import { ROLE_NAME } from './lib/types';

export function App() {
  const a = useStore(auth);
  const s = useStore(sync);
  const route = useHashRoute();

  if (a.status === 'loading') {
    return <div class="login-wrap muted">載入中…</div>;
  }
  if (a.status !== 'authed' || !a.profile) {
    return (
      <>
        <LoginPage />
        <Toasts />
      </>
    );
  }
  const p = a.profile;
  const path = route.replace(/^#/, '').split('?')[0] || '/';
  const links: { to: string; label: string; show: boolean }[] = [
    { to: '/', label: '班表', show: true },
    { to: '/staff', label: '人員', show: isEditor(p) },
    { to: '/timetable', label: '門診時間表', show: isEditor(p) },
    { to: '/accounts', label: '帳號', show: isOwner(p) },
    { to: '/settings', label: '設定', show: true },
  ];
  let page;
  switch (path) {
    case '/staff':
      page = isEditor(p) ? <StaffPage /> : <ScheduleEditor />;
      break;
    case '/timetable':
      page = isEditor(p) ? <TimetablePage /> : <ScheduleEditor />;
      break;
    case '/accounts':
      page = isOwner(p) ? <AccountsPage /> : <ScheduleEditor />;
      break;
    case '/settings':
      page = <SettingsPage />;
      break;
    default:
      page = <ScheduleEditor />;
  }
  const statusTitle = a.demo
    ? '離線預覽模式：資料只在這台裝置'
    : !s.online
      ? '離線：修改會先存在本機，連線後自動同步'
      : s.syncing
        ? '同步中…'
        : `已連線${s.lastSync ? '，最後同步 ' + fmtDateTime(s.lastSync) : ''}${s.pending ? `，待送出 ${s.pending} 筆` : ''}`;
  return (
    <>
      <header class="topbar">
        <span class="brand">助理排班</span>
        <nav>
          {links
            .filter((l) => l.show)
            .map((l) => (
              <a key={l.to} href={`#${l.to}`} class={path === l.to ? 'active' : ''}>
                {l.label}
              </a>
            ))}
        </nav>
        <span class="who" title={statusTitle}>
          <span class={`statusdot ${a.demo || !s.online ? 'off' : s.syncing ? 'syncing' : ''}`} onClick={() => void syncNow()} style={{ cursor: 'pointer' }} />
          {s.pending > 0 && <span class="badge" title="待同步">{s.pending}</span>}
          <span>
            {p.display_name} <span style={{ opacity: 0.8 }}>({a.demo ? '預覽' : ROLE_NAME[p.role]})</span>
          </span>
          <button onClick={() => void logout()}>{a.demo ? '離開預覽' : '登出'}</button>
        </span>
      </header>
      <main class="page">
        {a.offline && !a.demo && <div class="banner banner-warn small">目前以本機快取離線使用；修改會在連線後自動同步。</div>}
        {a.demo && <div class="banner banner-info small">離線預覽模式：所有資料只存在這台裝置，不會同步到雲端。要正式使用請「離開預覽」後登入。</div>}
        {page}
      </main>
      <Toasts />
    </>
  );
}
