"use client";

import { createContext, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Highlighter, Trash2 } from "lucide-react";
import { addHighlight, parseHighlights, type IdeaHighlights, type TextHighlight } from "@/lib/idea-highlights";
import { useFloatingPanel } from "./use-floating-panel";
import { useSurface } from "./use-surface";

const emptyHighlights: IdeaHighlights = {};
const textSelector = "[data-highlight-source]";
const regionSelector = ".ih-thread-comments,.ih-thread-aside";
export const HighlightRanges = createContext<IdeaHighlights>(emptyHighlights);

interface SelectionRange extends TextHighlight {
  source: string;
}

function sourceAt(node: Node): HTMLElement | null {
  return (node instanceof Element ? node : node.parentElement)?.closest(textSelector) ?? null;
}

function selectedHighlights(root: HTMLElement, selection: Selection | null): SelectionRange[] {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return [];
  const range = selection.getRangeAt(0);
  const origin = selection.anchorNode && sourceAt(selection.anchorNode);
  if (!origin || !root.contains(range.commonAncestorContainer)) return [];
  const region = origin.closest(regionSelector);
  if (!region?.contains(range.commonAncestorContainer)) return [];
  const sources = origin.contains(range.commonAncestorContainer) ? [origin] : region.querySelectorAll<HTMLElement>(textSelector);
  const prefix = document.createRange();
  const offsets = (source: HTMLElement, node: Node, offset: number, fallback: number) => {
    if (!source.contains(node)) return fallback;
    prefix.selectNodeContents(source);
    prefix.setEnd(node, offset);
    return prefix.toString().length;
  };
  const result: SelectionRange[] = [];
  for (const source of sources) {
    if (!range.intersectsNode(source) || !source.getClientRects().length) continue;
    const text = source.textContent ?? "";
    const start = offsets(source, range.startContainer, range.startOffset, 0);
    const end = offsets(source, range.endContainer, range.endOffset, text.length);
    if (text.slice(start, end).trim() && source.dataset.highlightSource) {
      result.push({ source: source.dataset.highlightSource, start, end });
    }
  }
  return result;
}

function readHighlights(storageKey: string) {
  try {
    return parseHighlights(localStorage.getItem(storageKey) ?? "{}");
  } catch {
    return undefined;
  }
}

export function useIdeaHighlights(root: RefObject<HTMLElement | null>, ideaId: string, userId: string | undefined) {
  const storageKey = `ih-highlights:v1:${JSON.stringify([userId ?? null, ideaId])}`;
  const [enabled, setEnabled] = useState(false);
  const [saved, setSaved] = useState({ key: "", ranges: emptyHighlights });
  const [notice, setNotice] = useState("");
  const [target, setTarget] = useState<HighlightTarget | null>(null);
  const cache = useRef({ ...saved, persisted: true });
  const ranges = saved.key === storageKey ? saved.ranges : emptyHighlights;
  const active = enabled && saved.key === storageKey;
  const closeMenu = useCallback(() => setTarget(null), []);

  useEffect(() => {
    const sync = () => {
      const current = { key: storageKey, ranges: readHighlights(storageKey) ?? emptyHighlights };
      cache.current = { ...current, persisted: true };
      setSaved(current);
    };
    sync();
    setEnabled(false);
    setTarget(null);
    setNotice("");
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) {
        sync();
        setTarget(null);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  const update = useCallback((change: (next: IdeaHighlights) => void, message: string) => {
    // Incorporate changes from other tabs before writing. Keep a usable in-memory copy when storage is blocked.
    const cached = cache.current;
    const fallback = cached.key === storageKey ? cached.ranges : emptyHighlights;
    const next = { ...(cached.key === storageKey && !cached.persisted ? fallback : readHighlights(storageKey) ?? fallback) };
    change(next);
    const current = { key: storageKey, ranges: next };
    setSaved(current);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      cache.current = { ...current, persisted: true };
      setNotice(message);
    } catch {
      cache.current = { ...current, persisted: false };
      setNotice("Trình duyệt không lưu được highlight sau khi tải lại trang.");
    }
  }, [storageKey]);

  useEffect(() => {
    const container = root.current;
    if (!active || !container) return;
    let pointerDown = false, touchDown = false, touch = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const commit = () => {
      const selection = window.getSelection();
      const selected = selectedHighlights(container, selection);
      if (!selected.length) return;
      selection?.removeAllRanges();
      setTarget(null);
      update(next => {
        for (const range of selected) next[range.source] = addHighlight(next[range.source] ?? [], { start: range.start, end: range.end });
      }, "Đã tô đoạn đã chọn.");
    };
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (!pointerDown && !touchDown) timer = setTimeout(commit, delay);
    };
    const onSelection = () => schedule(touch ? 850 : 160);
    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      clearTimeout(timer);
      touch = event.pointerType === "touch";
      pointerDown = !touch;
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (!event.isPrimary || event.pointerType === "touch") return;
      pointerDown = false;
      schedule(event.type === "pointerup" ? 0 : 160);
    };
    const onTouchStart = () => { touch = true; touchDown = true; clearTimeout(timer); };
    const onTouchEnd = (event: TouchEvent) => { touchDown = event.touches.length > 0; schedule(850); };
    const onBlur = () => { pointerDown = false; touchDown = false; clearTimeout(timer); };
    document.addEventListener("selectionchange", onSelection);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerEnd, true);
    document.addEventListener("pointercancel", onPointerEnd, true);
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
    document.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true });
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerEnd, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchEnd, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [active, root, update]);

  function toggle() {
    window.getSelection()?.removeAllRanges();
    setTarget(null);
    setNotice(active ? "Đã tắt bút highlight." : "Bôi đen đoạn chữ để highlight.");
    setEnabled(!active);
  }

  function openMenu(element: HTMLElement) {
    const source = element.closest<HTMLElement>(textSelector);
    if (!source?.dataset.highlightSource) return;
    setTarget({ element, source: source.dataset.highlightSource, start: Number(element.dataset.highlightStart), end: Number(element.dataset.highlightEnd), href: element.dataset.highlightHref });
  }

  function onClick(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof HTMLElement) || !sourceAt(event.target)) return;
    const selection = window.getSelection();
    if (active && selection && !selection.isCollapsed) {
      event.preventDefault();
      return;
    }
    const mark = event.target.closest<HTMLElement>(".ih-text-highlight");
    if (mark) {
      event.preventDefault();
      openMenu(mark);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLElement && event.target.matches(".ih-text-highlight")) {
      event.preventDefault();
      openMenu(event.target);
    }
  }

  const menu = target && saved.key === storageKey && <HighlightMenu key={`${target.source}:${target.start}:${target.end}`} target={target}
    onClose={closeMenu} onRemove={() => {
      update(next => {
        const remaining = (next[target.source] ?? []).filter(range => range.start !== target.start || range.end !== target.end);
        if (remaining.length) next[target.source] = remaining;
        else delete next[target.source];
      }, "Đã xóa highlight.");
      setTarget(null);
    }}/>;

  return { ranges, active, notice, toggle, onClick, onKeyDown, menu };
}

export function HighlightPen({ active, disabled, onClick, className = "" }: {
  active: boolean; disabled?: boolean; onClick: () => void; className?: string;
}) {
  return <button type="button" className={`ih-about-toggle ih-highlight-pen ${className}`} aria-label="Bút highlight"
    aria-pressed={active} title={active ? "Tắt bút highlight" : "Bật bút highlight"} disabled={disabled} onClick={onClick}>
    <Highlighter size={17} aria-hidden="true"/>
  </button>;
}

interface HighlightTarget extends SelectionRange {
  element: HTMLElement;
  href?: string;
}

function HighlightMenu({ target, onClose, onRemove }: { target: HighlightTarget; onClose: () => void; onRemove: () => void }) {
  const anchor = useRef(target.element);
  anchor.current = target.element;
  const panel = useRef<HTMLDivElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const id = useId();
  const style = useFloatingPanel(true, anchor, panel, { width: 172, maxHeight: 110 });
  useSurface(true, onClose);

  useEffect(() => {
    if (style.visibility === "visible") remove.current?.focus({ preventScroll: true });
  }, [style.visibility]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !anchor.current.contains(event.target)) onClose();
    };
    const checkAnchor = () => { if (!anchor.current.isConnected || !anchor.current.getClientRects().length) onClose(); };
    const observer = new MutationObserver(checkAnchor);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "inert"] });
    document.addEventListener("pointerdown", outside);
    return () => { observer.disconnect(); document.removeEventListener("pointerdown", outside); };
  }, [onClose]);

  return createPortal(<div ref={panel} className="ih-comment-popover ih-highlight-popover" style={style} role="dialog" aria-labelledby={id}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose(); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor.current.focus({ preventScroll: true });
    }}>
    <span className="ih-sr" id={id}>Tùy chọn highlight</span>
    <button ref={remove} type="button" className="ih-highlight-remove" onClick={() => {
      target.element.closest<HTMLElement>(textSelector)?.focus({ preventScroll: true });
      onRemove();
    }}><Trash2 size={14} aria-hidden="true"/>Xóa highlight</button>
    {target.href && <a href={target.href} target="_blank" rel="noopener noreferrer" onClick={onClose}><ExternalLink size={14} aria-hidden="true"/>Mở liên kết</a>}
  </div>, target.element.closest("dialog") ?? document.body);
}
