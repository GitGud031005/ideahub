"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import { MEETING_CHAT_MAX_LENGTH, type MeetingChatMessage } from "@/lib/meeting-chat";
import styles from "./meeting-room.module.css";

const messageTime = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });

export function MeetingChat({ open, connected, messages, userId, onSend }: {
  open: boolean;
  connected: boolean;
  messages: MeetingChatMessage[];
  userId: string;
  onSend: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useLayoutEffect(() => {
    if (!open) return;
    following.current = true;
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

  return <div className={styles.chatBody} hidden={!open}>
    <div ref={list} className={styles.chatLog} role="log" aria-label="Tin nhắn cuộc họp" tabIndex={0}
      onScroll={event => {
        const pane = event.currentTarget;
        following.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 32;
      }}>
      {!messages.length && <p className={styles.chatEmpty}>Tin nhắn bạn nhận từ khi vào phòng sẽ hiện ở đây.</p>}
      {messages.map(message => <div key={`${message.authorId}:${message.id}`} className={styles.chatMessage} data-own={message.authorId === userId}>
        <div className={styles.chatMessageMeta}>
          <strong>{message.authorId === userId ? "Bạn" : message.author}</strong>
          <time dateTime={new Date(message.receivedAt).toISOString()}>{messageTime.format(message.receivedAt)}</time>
        </div>
        <p>{message.text}</p>
      </div>)}
    </div>
    {!connected && <p className={styles.chatStatus} role="status">Đang chờ kết nối để gửi tin nhắn.</p>}
    {error && <p className={styles.chatStatus} role="alert">{error}</p>}
    <form className={styles.chatForm} onSubmit={submit}>
      <textarea aria-label="Tin nhắn" placeholder="Nhắn cho mọi người…" rows={2} maxLength={MEETING_CHAT_MAX_LENGTH}
        value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }} />
      <button type="submit" className={styles.chatSend} aria-label="Gửi tin nhắn" disabled={!connected || sending || !draft.trim()}>
        <Send size={18} aria-hidden="true" />
      </button>
    </form>
  </div>;
}
