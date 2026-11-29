"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Camera, CameraOff, Clock3, Hand, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, UsersRound, Volume2, X } from "lucide-react";
import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, type Participant } from "livekit-client";
import { ApiError, api } from "@/lib/api-client";
import type { Author } from "@/lib/domain";
import { MEETING_API_PATH, MEETING_CAPACITY, MEETING_HAND_ATTRIBUTE, meetingClock, type MeetingJoin, type MeetingStatus } from "@/lib/meeting";
import { decodeMeetingChat, encodeMeetingChat, MEETING_CHAT_MAX_MESSAGES, MEETING_CHAT_TOPIC, type MeetingChatMessage } from "@/lib/meeting-chat";
import { MeetingChat } from "./meeting-chat";
import { MeetingAvatar, MeetingControl } from "./meeting-controls";
import { MeetingLinkShare } from "./meeting-link-share";
import { MeetingPresentation } from "./meeting-presentation";
import { mediaMessage } from "./meeting-preview";
import styles from "./meeting-room.module.css";

type Props = {
  title: string;
  user: Author;
  credentials: MeetingJoin;
  mic: boolean;
  camera: boolean;
  received: number;
  status?: MeetingStatus;
  statusReceived: number;
  statusError: unknown;
  exit: (message: string, expiredId?: string) => void;
  refresh: () => void;
};

const changes = [
  RoomEvent.ParticipantDisconnected, RoomEvent.ParticipantNameChanged,
  RoomEvent.ParticipantAttributesChanged,
  RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
  RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.ActiveSpeakersChanged,
  RoomEvent.ConnectionStateChanged, RoomEvent.AudioPlaybackStatusChanged,
] as const;

type SidePanel = "chat" | "people";
type ChatState = { panel: SidePanel | null; unread: number; messages: MeetingChatMessage[] };

function addChatMessage(chat: ChatState, message: MeetingChatMessage, incoming: boolean): ChatState {
  if (chat.messages.some(item => item.id === message.id && item.authorId === message.authorId)) return chat;
  return {
    ...chat,
    unread: incoming && chat.panel !== "chat" ? Math.min(100, chat.unread + 1) : chat.unread,
    messages: [...chat.messages.slice(1 - MEETING_CHAT_MAX_MESSAGES), message],
  };
}

function RaisedHand() {
  return <span className={styles.raisedHand} role="img" aria-label="Đang giơ tay" title="Đang giơ tay">
    <Hand size={15} aria-hidden="true" />
  </span>;
}

function RosterPerson({ participant, local, avatarUrl }: { participant: Participant; local: boolean; avatarUrl?: string | null }) {
  const name = participant.name || "Thành viên";
  return <li>
    <MeetingAvatar name={name} avatarUrl={avatarUrl} />
    <span>{name}{local && " (bạn)"}</span>
    <div className={styles.rosterSignals}>
      {participant.attributes[MEETING_HAND_ATTRIBUTE] === "1" && <RaisedHand />}
      {participant.isMicrophoneEnabled ? <Mic size={16} role="img" aria-label="Mic bật" /> : <MicOff size={16} role="img" aria-label="Mic tắt" />}
    </div>
  </li>;
}

function stopLocal(room: Room) {
  for (const publication of room.localParticipant.trackPublications.values()) publication.track?.stop();
  void room.disconnect().catch(() => {});
}

function TrackElement({ track, audio = false, mirror = false }: { track: Track; audio?: boolean; mirror?: boolean }) {
  const element = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    track.attach(node);
    return () => { track.detach(node); };
  }, [track]);
  return audio
    ? <audio ref={node => { element.current = node; }} autoPlay />
    : <video ref={node => { element.current = node; }} className={mirror ? styles.mirror : undefined} autoPlay muted playsInline />;
}

function Tile({ participant, speaking, local, avatarUrl }: {
  participant: Participant; speaking: boolean; local: boolean; avatarUrl?: string | null;
}) {
  const item = participant.getTrackPublication(Track.Source.Camera);
  const name = participant.name || "Thành viên";
  return <figure className={`${styles.tile} ${speaking ? styles.speaking : ""}`}>
    {item?.track && !item.isMuted ? <TrackElement track={item.track} mirror={local} /> :
      <div className={styles.tileAvatar}><MeetingAvatar name={name} avatarUrl={avatarUrl} /></div>}
    {participant.attributes[MEETING_HAND_ATTRIBUTE] === "1" && <RaisedHand />}
    <figcaption>
      <span title={name}>{local ? "Bạn" : name}</span>
      {!participant.isMicrophoneEnabled && <span className={styles.mutedMic} role="img" aria-label="Mic tắt"><MicOff size={14} aria-hidden="true" /></span>}
      {speaking && <span className={styles.speakingDot} role="img" aria-label="Đang nói" />}
    </figcaption>
  </figure>;
}

function countdown(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes % 60).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

export function MeetingCall({ title, user, credentials, mic, camera, received, status, statusReceived, statusError, exit, refresh }: Props) {
  const row = credentials.status.session!;
  const [room, setRoom] = useState<Room | null>(null);
  const [, redraw] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [clientNow, setClientNow] = useState(received);
  const [opened, setOpened] = useState(false);
  const [presenterId, setPresenterId] = useState("");
  const [handPending, setHandPending] = useState(false);
  const [chat, setChat] = useState<ChatState>({ panel: null, unread: 0, messages: [] });
  const terminated = useRef(false);
  const peopleButton = useRef<HTMLButtonElement>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const panelClose = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (chat.panel) panelClose.current?.focus({ preventScroll: true });
  }, [chat.panel]);

  useEffect(() => {
    const call = new Room({ adaptiveStream: true, dynacast: true });
    let disposed = false;
    setRoom(call);
    let frame: number | null = null;
    const sync = () => {
      if (disposed || frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!disposed) redraw(value => value + 1);
      });
    };
    const resync = () => { sync(); refresh(); };
    const disconnected = (reason?: DisconnectReason) => {
      if (disposed || terminated.current || reason === DisconnectReason.CLIENT_INITIATED) return;
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) exit("Tài khoản của bạn đã chuyển sang thiết bị khác.");
      else if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED) exit("Kết nối với phòng đã kết thúc.");
      else exit("Không thể duy trì kết nối. Bạn có thể vào lại nếu phiên còn mở.");
    };
    const pagehide = () => stopLocal(call);
    const pageshow = (event: PageTransitionEvent) => {
      if (event.persisted) exit("Bạn đã rời phòng. Bạn có thể vào lại nếu phiên còn mở.");
    };
    for (const event of changes) call.on(event, sync);
    call.on(RoomEvent.ParticipantConnected, sync);
    call.on(RoomEvent.DataReceived, (bytes, sender, _kind, topic) => {
      if (disposed || terminated.current || !sender || topic !== MEETING_CHAT_TOPIC) return;
      const packet = decodeMeetingChat(bytes);
      if (!packet) return;
      const message = { ...packet, authorId: sender.identity, author: sender.name || "Thành viên", receivedAt: Date.now() };
      setChat(current => addChatMessage(current, message, true));
    });
    call.on(RoomEvent.Reconnected, resync).on(RoomEvent.Disconnected, disconnected);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pageshow", pageshow);

    void call.connect(credentials.url, credentials.token).then(async () => {
      if (disposed || terminated.current) { stopLocal(call); return; }
      setOpened(true);
      resync();
      const results = await Promise.allSettled([
        mic ? call.localParticipant.setMicrophoneEnabled(true) : Promise.resolve(),
        camera ? call.localParticipant.setCameraEnabled(true) : Promise.resolve(),
      ]);
      if (disposed || terminated.current) { stopLocal(call); return; }
      const microphone = results[0];
      const cameraResult = results[1];
      if (microphone.status === "rejected") setError(mediaMessage(microphone.reason, "audio"));
      else if (cameraResult.status === "rejected") setError(mediaMessage(cameraResult.reason, "video"));
    }).catch(() => {
      if (!disposed && !terminated.current) exit("Chưa kết nối được với phòng. Hãy kiểm tra mạng và thử vào lại.");
    });

    return () => {
      disposed = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pageshow", pageshow);
      call.removeAllListeners();
      stopLocal(call);
    };
  }, [credentials, mic, camera, exit, refresh]);

  useEffect(() => {
    const tick = () => setClientNow(Date.now());
    const resume = () => { tick(); refresh(); };
    const visible = () => { if (document.visibilityState === "visible") resume(); };
    const interval = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [refresh]);

  const useLatest = !!status && statusReceived >= received;
  const source = useLatest ? status! : credentials.status;
  const sourceReceived = useLatest ? statusReceived : received;
  const serverNow = source.serverNow + Math.max(0, clientNow - sourceReceived);
  const clock = meetingClock(row.warnAt!, row.expiresAt!, serverNow);
  const denied = statusError instanceof ApiError && [401, 403, 404].includes(statusError.status);
  const ended = useLatest && (status?.session?.id !== row.id || status.session.phase !== "active");
  const expired = clock.expired || (ended && status?.session?.id === row.id && status.session.reason === "expired");
  useEffect(() => {
    if (terminated.current || (!ended && !denied && !expired)) return;
    terminated.current = true;
    if (room) stopLocal(room);
    exit(expired ? "Phiên họp đã hết thời gian." : denied ? "Bạn không còn quyền vào phòng." : "Cuộc họp đã kết thúc.",
      expired ? row.id : undefined);
  }, [room, ended, denied, expired, exit, row.id]);

  const local = room?.localParticipant;
  const remotes = room ? [...room.remoteParticipants.values()] : [];
  const participants = local && opened ? [local, ...remotes] : [];
  const raised = participants.filter(participant => participant.attributes[MEETING_HAND_ATTRIBUTE] === "1");
  const otherParticipants = participants.filter(participant => participant.attributes[MEETING_HAND_ATTRIBUTE] !== "1");
  const avatarFor = (participant: Participant) => participant === local ? user.avatarUrl : participant.metadata;
  const speaking = new Set(room?.activeSpeakers.map(speaker => speaker.identity));
  const screens = participants.flatMap(participant => {
    const publication = participant.getTrackPublication(Track.Source.ScreenShare);
    return publication?.track && !publication.isMuted
      ? [{ id: participant.identity, name: participant.name || "thành viên", track: publication.track }]
      : [];
  });
  const screen = screens.find(presentation => presentation.id === presenterId) ?? screens[0];
  const connected = room?.state === ConnectionState.Connected;
  const handRaised = local?.attributes[MEETING_HAND_ATTRIBUTE] === "1";
  const label = opened ? "Đang kết nối lại…" : "Đang kết nối…";

  async function toggle(device: "microphone" | "camera" | "screen") {
    if (!local || !connected || pending) return;
    if (device === "screen" && !local.isScreenShareEnabled && typeof navigator.mediaDevices?.getDisplayMedia !== "function") {
      setError("Trình duyệt này chưa hỗ trợ phát màn hình. Bạn vẫn có thể xem và phóng to phần trình chiếu.");
      return;
    }
    setPending(true);
    setError("");
    try {
      if (device === "microphone") await local.setMicrophoneEnabled(!local.isMicrophoneEnabled);
      if (device === "camera") await local.setCameraEnabled(!local.isCameraEnabled);
      if (device === "screen") await local.setScreenShareEnabled(!local.isScreenShareEnabled);
      if (terminated.current && room) stopLocal(room);
    } catch (failure) { setError(mediaMessage(failure, device === "microphone" ? "audio" : device === "camera" ? "video" : "screen")); }
    finally { setPending(false); }
  }

  async function toggleHand() {
    if (!connected || handPending || terminated.current) return;
    setHandPending(true);
    setError("");
    try {
      await api(MEETING_API_PATH, { method: "POST", body: JSON.stringify({ action: "hand", sessionId: row.id, raised: !handRaised }) });
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Chưa thể cập nhật trạng thái giơ tay. Vui lòng thử lại.");
    } finally {
      setHandPending(false);
    }
  }

  async function sendChat(text: string) {
    if (!room || room.state !== ConnectionState.Connected || terminated.current) throw new Error("Meeting disconnected");
    const packet = { id: crypto.randomUUID(), text };
    await room.localParticipant.publishData(encodeMeetingChat(packet), { reliable: true, topic: MEETING_CHAT_TOPIC });
    const message = { ...packet, authorId: user.id, author: user.name, receivedAt: Date.now() };
    setChat(current => addChatMessage(current, message, false));
  }

  function closePanel() {
    setChat(current => ({ ...current, panel: null }));
    (chat.panel === "people" ? peopleButton : chatButton).current?.focus({ preventScroll: true });
  }

  function togglePanel(panel: SidePanel) {
    setChat(current => ({
      ...current,
      panel: current.panel === panel ? null : panel,
      unread: panel === "chat" ? 0 : current.unread,
    }));
  }

  const renderRosterPerson = (participant: Participant) => <RosterPerson key={participant.identity}
    participant={participant} local={participant === local} avatarUrl={avatarFor(participant)} />;

  return <section className={styles.call}>
    <div className={styles.callStage}>
      <div className={styles.stageViewport} data-presenting={!!screen} tabIndex={screen ? undefined : 0}>
        <div className={screen ? styles.presentationLayout : styles.stage} role="region" aria-label="Video và màn hình chia sẻ">
          {screen && <MeetingPresentation key={screen.id} presenters={screens} presenterId={screen.id} selectPresenter={setPresenterId}>
            <TrackElement track={screen.track} />
          </MeetingPresentation>}
          {participants.length ? <div className={screen ? styles.presentationPeople : styles.grid}
            data-count={screen ? undefined : participants.length}
            tabIndex={screen ? 0 : undefined} aria-label={screen ? "Video người tham gia" : undefined}>
            {participants.map(participant => <Tile key={participant.identity}
              participant={participant} local={participant === local} speaking={speaking.has(participant.identity)} avatarUrl={avatarFor(participant)} />)}
          </div> : <div className={styles.connecting}>
            <span className={styles.spinner} aria-hidden="true" />
            <p>{label}</p>
          </div>}
          {opened && !connected && !screen && <p className={styles.reconnecting}>Video và âm thanh sẽ tiếp tục khi có kết nối.</p>}
        </div>
      </div>
      <aside id="meeting-sidebar" className={styles.sidebar} aria-labelledby="meeting-sidebar-title" hidden={!chat.panel}
        onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.stopPropagation();
            closePanel();
          }
        }}>
        <div className={styles.sidebarHeading}>
          <h2 id="meeting-sidebar-title">{chat.panel === "people" ? "Người tham gia" : "Chat cuộc họp"}</h2>
          {chat.panel === "people" && <span className={styles.sidebarCount}>{participants.length}/{MEETING_CAPACITY}</span>}
          <button type="button" ref={panelClose} className={styles.utilityButton}
            aria-label={chat.panel === "people" ? "Đóng danh sách" : "Đóng chat"} onClick={closePanel}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <MeetingChat open={chat.panel === "chat"} connected={connected} messages={chat.messages} userId={user.id} onSend={sendChat} />
        {chat.panel === "people" && <div className={styles.peopleList}>
          {raised.length > 0 && <section className={styles.raisedGroup} aria-labelledby="meeting-raised-title">
            <h3 id="meeting-raised-title"><Hand size={15} aria-hidden="true" /> Đang giơ tay <span>{raised.length}</span></h3>
            <ul>{raised.map(renderRosterPerson)}</ul>
          </section>}
          {otherParticipants.length > 0 && <section aria-labelledby="meeting-attendees-title">
            <h3 id="meeting-attendees-title">Trong phòng <span>{otherParticipants.length}</span></h3>
            <ul>{otherParticipants.map(renderRosterPerson)}</ul>
          </section>}
        </div>}
      </aside>
    </div>
    {remotes.flatMap(participant => [...participant.audioTrackPublications.values()].map(publication =>
      publication.track ? <TrackElement key={publication.trackSid} track={publication.track} audio /> : null))}
    <footer className={styles.callFooter}>
      {clock.warning && <aside className={styles.warning}>
        <Clock3 size={18} aria-hidden="true" />
        <p role="status">Phòng sẽ tự đóng khi hết giờ.</p>
        <span aria-label="Thời gian còn lại" role="timer">{countdown(clock.remainingSeconds)}</span>
      </aside>}
      {connected && room && !room.canPlaybackAudio && <button className={styles.audioStart} onClick={() => {
        setError("");
        void room.startAudio().catch(() => setError("Chạm lại để bật âm thanh."));
      }}><Volume2 size={19} aria-hidden="true" /> Bật âm thanh cuộc họp</button>}
      {error && <div className={styles.callError}>
        <p role="alert">{error}</p>
        <button type="button" aria-label="Đóng thông báo" onClick={() => setError("")}><X size={17} aria-hidden="true" /></button>
      </div>}
      <div className={styles.callToolbar}>
        <div className={styles.callHeading}>
          <h1>{title}</h1>
          <p className={styles.callMeta}>{connected ? <>
            <span className={styles.connectedDot} aria-hidden="true" /> Đang họp
            <span className={styles.elapsed} role="timer" aria-label="Thời gian đã họp">{countdown(Math.max(0, Math.floor((serverNow - row.startedAt!) / 1000)))}</span>
          </> : <span role="status">{label}</span>}</p>
        </div>
        <div className={styles.controls} role="group" aria-label="Điều khiển cuộc họp">
          <div className={styles.deviceControls}>
            <MeetingControl icon={local?.isMicrophoneEnabled ? Mic : MicOff} label="Mic" pressed={!!local?.isMicrophoneEnabled}
              disabled={!connected || pending} onClick={() => void toggle("microphone")} />
            <MeetingControl icon={local?.isCameraEnabled ? Camera : CameraOff} label="Camera" pressed={!!local?.isCameraEnabled}
              disabled={!connected || pending} onClick={() => void toggle("camera")} />
          </div>
          <div className={styles.meetingTools}>
            <MeetingControl icon={MonitorUp} label="Trình chiếu" pressed={!!local?.isScreenShareEnabled}
              disabled={!connected || pending} onClick={() => void toggle("screen")} />
            <MeetingControl icon={Hand} label="Giơ tay" pressed={handRaised} disabled={!connected || handPending} onClick={() => void toggleHand()} />
          </div>
          <a className={styles.leave} href="/" aria-label="Rời phòng" title="Rời phòng"
            onClick={() => { terminated.current = true; if (room) stopLocal(room); }}>
            <PhoneOff size={20} aria-hidden="true" /> <span>Rời phòng</span>
          </a>
        </div>
        <div className={styles.callActions}>
          <MeetingLinkShare title={title} compact />
          <button type="button" className={styles.utilityButton} ref={peopleButton}
            aria-label={`Người tham gia (${participants.length})${raised.length ? `, ${raised.length} đang giơ tay` : ""}`}
            aria-controls="meeting-sidebar" aria-expanded={chat.panel === "people"} title="Người tham gia"
            onClick={() => togglePanel("people")} disabled={!participants.length}>
            <UsersRound size={20} aria-hidden="true" />
            <span className={styles.utilityBadge} data-raised={raised.length > 0} aria-hidden="true">{raised.length || participants.length}</span>
          </button>
          <button type="button" className={styles.utilityButton} ref={chatButton}
            aria-label={chat.unread ? `Chat, ${chat.unread > 99 ? "hơn 99" : chat.unread} tin mới` : "Chat"}
            aria-controls="meeting-sidebar" aria-expanded={chat.panel === "chat"} title="Chat"
            onClick={() => togglePanel("chat")}>
            <MessageSquare size={20} aria-hidden="true" />
            {chat.unread > 0 && <span className={styles.utilityBadge} aria-hidden="true">{chat.unread > 99 ? "99+" : chat.unread}</span>}
          </button>
        </div>
      </div>
    </footer>
  </section>;
}
