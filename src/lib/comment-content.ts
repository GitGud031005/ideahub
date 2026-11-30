export const COMMENT_MAX_WORDS = 10_000;
export const COMMENT_TEXT_JSON_BYTES = 256_000;
export const COMMENT_REQUEST_BYTES = COMMENT_TEXT_JSON_BYTES + 32_768;

const utf8 = new TextEncoder();

export function commentTextError(text: string): string | undefined {
  if (text.includes("\0")) return "Nội dung chứa ký tự không được hỗ trợ";
  if (text.length > COMMENT_TEXT_JSON_BYTES ||
    utf8.encode(JSON.stringify(text)).byteLength > COMMENT_TEXT_JSON_BYTES) {
    return "Nội dung quá lớn. Hãy chia thành nhiều tin nhắn";
  }
  if ((text.match(/\S+/g)?.length ?? 0) > COMMENT_MAX_WORDS) return "Mỗi tin nhắn tối đa 10.000 từ";
}
