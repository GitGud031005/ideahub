"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Send, X } from "lucide-react";
import { MEETING_CHAT_MAX_LENGTH, type MeetingChatMessage } from "@/lib/meeting-chat";
import styles from "./meeting-room.module.css";

export function MeetingChat({ open, connected, messages, userId, onClose, onSend }: {
  open: boolean;
  connected: boolean;
  messages: MeetingChatMessage[];
  userId: string;
  onClose: () => void;
  onSend: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const following = useRef(true);

  useLayoutEffect(() => {
    if (!open) return;
    following.current = true;
    close.current?.focus({ preventScroll: true });
  }, [open]);

  useLayoutEffect(() => {
    if (open && following.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [open, messages]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!connected || sending || !text || text.length > MEETING_CHAT_MAX_LENGTH) return;
    setSending(true);
    setError("");
    try {
      await onSend(text);
      following.current = true;
      if (list.current) list.current.scrollTop = list.current.scrollHeight;
      setDraft(current => current === draft ? "" : current);
    } catch {
      setError("Chưa gửi được tin nhắn. Bạn có thể thử lại.");
    } finally {
      setSending(false);
    }
  }

  return <aside id="meeting-chat" className={styles.chatPanel} aria-labelledby="meeting-chat-title" hidden={!open}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <div className={styles.chatHeading}>
      <h2 id="meeting-chat-title">Chat cuộc họp</h2>
      <button type="button" ref={close} className={styles.iconButton} aria-label="Đóng chat" onClick={onClose}>
        <X size={19} aria-hidden="true" />
      </button>
    </div>
    <div ref={list} className={styles.chatLog} role="log" aria-label="Tin nhắn cuộc họp" tabIndex={0}
      onScroll={event => {
        const pane = event.currentTarget;
        following.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 32;
      }}>
      {!messages.length && <p className={styles.chatEmpty}>Bạn sẽ thấy tin nhắn gửi từ lúc vào phòng.</p>}
      {messages.map(message => <div key={`${message.authorId}:${message.id}`} className={styles.chatMessage} data-own={message.authorId === userId}>
        <strong>{message.authorId === userId ? "Bạn" : message.author}</strong>
        <p>{message.text}</p>
      </div>)}
    </div>
    {!connected && <p className={styles.chatStatus} role="status">Đang chờ kết nối để gửi tin nhắn.</p>}
    {error && <p className={styles.chatStatus} role="alert">{error}</p>}
    <form className={styles.chatForm} onSubmit={submit}>
      <textarea aria-label="Tin nhắn" placeholder="Nhập tin nhắn…" rows={2} maxLength={MEETING_CHAT_MAX_LENGTH}
        value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }} />
      <button type="submit" className={styles.iconButton} aria-label="Gửi tin nhắn" disabled={!connected || sending || !draft.trim()}>
        <Send size={18} aria-hidden="true" />
      </button>
    </form>
  </aside>;
}
