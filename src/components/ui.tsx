import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { toasts, useStore } from '../lib/store';

export function Toasts() {
  const { list } = useStore(toasts);
  if (!list.length) return null;
  return (
    <div class="toasts">
      {list.map((t) => (
        <div key={t.id} class={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren; width?: number; footer?: ComponentChildren }) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    document.addEventListener('keydown', fn);
    return () => document.removeEventListener('keydown', fn);
  }, [props.onClose]);
  return (
    <div class="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="modal" style={{ width: props.width ? `${props.width}px` : undefined }}>
        <div class="modal-head">
          <strong>{props.title}</strong>
          <button class="btn-icon" onClick={props.onClose} title="關閉">
            ✕
          </button>
        </div>
        <div class="modal-body">{props.children}</div>
        {props.footer && <div class="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

/** 錨定在某個元素附近的浮動面板 */
export function Popover(props: { anchor: DOMRect; onClose: () => void; children: ComponentChildren; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number }>({ left: props.anchor.left, top: props.anchor.bottom + 4, maxHeight: 400 });
  useEffect(() => {
    const w = props.width ?? 300;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(props.anchor.left, vw - w - 8));
    const below = vh - props.anchor.bottom - 12;
    const above = props.anchor.top - 12;
    if (below >= 260 || below >= above) setPos({ left, top: props.anchor.bottom + 4, maxHeight: Math.max(160, below) });
    else {
      const h = Math.max(160, Math.min(above, 480));
      setPos({ left, top: Math.max(8, props.anchor.top - 4 - h), maxHeight: h });
    }
  }, [props.anchor, props.width]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) props.onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    setTimeout(() => document.addEventListener('mousedown', down), 0);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [props.onClose]);
  return (
    <div ref={ref} class="popover" style={{ left: pos.left, top: pos.top, width: props.width ?? 300, maxHeight: pos.maxHeight }}>
      {props.children}
    </div>
  );
}

export function Confirm(props: { title: string; text: string; onOk: () => void; onCancel: () => void; danger?: boolean; okText?: string }) {
  return (
    <Modal
      title={props.title}
      onClose={props.onCancel}
      width={380}
      footer={
        <>
          <button class="btn" onClick={props.onCancel}>
            取消
          </button>
          <button class={`btn ${props.danger ? 'btn-danger' : 'btn-primary'}`} onClick={props.onOk}>
            {props.okText ?? '確定'}
          </button>
        </>
      }
    >
      <p style={{ whiteSpace: 'pre-wrap' }}>{props.text}</p>
    </Modal>
  );
}

export function Prompt(props: { title: string; label: string; initial?: string; onOk: (v: string) => void; onCancel: () => void; placeholder?: string }) {
  const [v, setV] = useState(props.initial ?? '');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const ok = () => {
    if (v.trim()) props.onOk(v.trim());
  };
  return (
    <Modal
      title={props.title}
      onClose={props.onCancel}
      width={380}
      footer={
        <>
          <button class="btn" onClick={props.onCancel}>
            取消
          </button>
          <button class="btn btn-primary" onClick={ok} disabled={!v.trim()}>
            確定
          </button>
        </>
      }
    >
      <label class="field">
        <span>{props.label}</span>
        <input ref={ref} value={v} placeholder={props.placeholder} onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} />
      </label>
    </Modal>
  );
}

export function Chip(props: { color?: string; children: ComponentChildren; title?: string; class?: string }) {
  return (
    <span class={`chip ${props.class ?? ''}`} title={props.title} style={props.color ? { background: props.color } : undefined}>
      {props.children}
    </span>
  );
}
