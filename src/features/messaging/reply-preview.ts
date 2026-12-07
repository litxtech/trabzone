import { localMediaPath, type ChatMessage } from './services/messaging-service';

export function replyPreview(message: ChatMessage): NonNullable<ChatMessage['reply_preview']> {
  const first = message.media[0];
  const hidden = Boolean(message.deleted_at || message.view_once);
  const kind = hidden ? null : first?.media_type ?? message.kind;
  const legacyThumb = message.media_meta?.thumb_path;
  const thumb = first?.thumbnail_path || (typeof legacyThumb === 'string' ? legacyThumb : null);
  return {
    id: message.id,
    body: message.deleted_at ? null : message.body,
    kind: message.kind,
    sender_username: message.sender_username,
    sender_first_name: message.sender_first_name,
    deleted_at: message.deleted_at,
    has_media: Boolean(first || message.media_path),
    media_type: kind,
    thumb_path: kind === 'video' ? thumb : kind === 'image'
      ? thumb || (first?.local_uri ? localMediaPath(first.local_uri) : first?.storage_path) || message.media_path
      : null,
  };
}
