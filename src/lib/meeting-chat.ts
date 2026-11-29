export const MEETING_CHAT_TOPIC = "ideahub.meeting-chat.v1";
export const MEETING_CHAT_MAX_LENGTH = 1000;
export const MEETING_CHAT_MAX_MESSAGES = 200;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const messageId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export type MeetingChatPacket = { id: string; text: string };
export type MeetingChatMessage = MeetingChatPacket & { authorId: string; author: string; receivedAt: number };

export function encodeMeetingChat(packet: MeetingChatPacket) {
  return encoder.encode(JSON.stringify(packet));
}

export function decodeMeetingChat(bytes: Uint8Array): MeetingChatPacket | null {
  // JSON escaping can take up to six bytes per UTF-16 code unit.
  if (bytes.byteLength > MEETING_CHAT_MAX_LENGTH * 6 + 96) return null;
  try {
    const packet = JSON.parse(decoder.decode(bytes));
    if (!packet || typeof packet.id !== "string" || !messageId.test(packet.id) ||
      typeof packet.text !== "string" || packet.text.length > MEETING_CHAT_MAX_LENGTH) return null;
    const text = packet.text.trim();
    return text ? { id: packet.id, text } : null;
  } catch {
    return null;
  }
}
