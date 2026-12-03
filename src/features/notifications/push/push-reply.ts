import { addComment } from '@/features/comments/services/comment-service';
import type { CommentContentType } from '@/features/comments/types';
import { sendMessage } from '@/features/messaging/services/messaging-service';
import { supabase } from '@/services/supabase/client';

/**
 * Sistem bildirimi "Yanıtla" eyleminden gelen yanıtın hedefi.
 * `push_claim`'in `data` alanındaki bildirim kimlikleriyle birebir eşleşir.
 */
export type PushReplyTarget = {
  kind: string | null;
  entityType: string | null;
  entityId: string | null;
  /** `?comment=` parametresi içerebilir; hedef yorumu buradan çözülür. */
  route: string | null;
};

/** Route'taki `comment` sorgu parametresini çıkarır (post/reel/match ortak). */
function commentParamFromRoute(route: string | null): string | null {
  if (!route) {
    return null;
  }
  const match = /[?&]comment=([^&#]+)/.exec(route);
  if (!match?.[1]) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/**
 * Maç bildirimi `entity_id` alanına fikstürün sayısal kimliğini yazar;
 * `comment_add` ise fikstürün uuid'sini bekler. İkisini burada eşleriz.
 */
async function matchContentId(fixtureId: string): Promise<string | null> {
  const numeric = Number(fixtureId);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  const { data, error } = await supabase.rpc('sports_fixture_json', { p_id: numeric });
  if (error || !data || typeof data !== 'object') {
    return null;
  }
  const uid = (data as { uid?: unknown }).uid;
  return typeof uid === 'string' && uid.length > 0 ? uid : null;
}

/**
 * Bildirim yanıtını sunucuya yazar.
 *
 * `message` → `chat_send_message` (düz metin; konuşma `entity_id`).
 * `comment`/`mention` → `comment_add`; içerik `post`/`reel`/`match` olabilir,
 * `route` içindeki `comment` parametresi hedef yorumu verir (yoksa içerik
 * köküne yazılır).
 *
 * Yanıt her zaman kullanıcının adına, normal uygulama içi kurallarla gider:
 * RLS, engelleme, çocuk koruması ve oran sınırları sunucuda uygulanır.
 * Başarısızlıkta `false` döner; çağıran taraf kullanıcıyı hedefe yönlendirir.
 */
export async function deliverPushReply(
  target: PushReplyTarget,
  rawText: string,
): Promise<boolean> {
  const text = rawText.trim();
  if (!text || !target.entityId) {
    return false;
  }

  try {
    if (target.kind === 'message' && target.entityType === 'conversation') {
      const result = await sendMessage({
        conversationId: target.entityId,
        kind: 'text',
        // chat_send_message üst sınırı 4000 karakter.
        body: text.slice(0, 4000),
      });
      return result.ok;
    }

    if (target.kind === 'comment' || target.kind === 'mention') {
      let contentType: CommentContentType | null = null;
      let contentId = target.entityId;

      if (target.entityType === 'post' || target.entityType === 'reel') {
        contentType = target.entityType;
      } else if (target.entityType === 'match') {
        contentType = 'match';
        const uid = await matchContentId(target.entityId);
        if (!uid) {
          return false;
        }
        contentId = uid;
      }

      if (!contentType) {
        return false;
      }

      const result = await addComment({
        contentType,
        contentId,
        // comment_add üst sınırı 1000 karakter.
        body: text.slice(0, 1000),
        parentId: commentParamFromRoute(target.route),
      });
      return result.ok;
    }
  } catch {
    return false;
  }

  return false;
}
