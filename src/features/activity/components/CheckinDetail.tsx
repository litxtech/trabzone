import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Avatar, Button, Card } from '@/components/ui';
import { PostCard } from '@/features/feed/components/PostCard';
import { publicMediaUrl } from '@/features/media/media-service';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import { venueGradient } from '@/features/places/venue-gradient';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { useRouter } from '@/utils/router';
import { useCancelJoin, useJoinActivity, useVenuePeople } from '../hooks/use-activities';
import { activityPlaceRegion, type ActivityEntry } from '../types';
import { JoinRequestsSheet } from './ActivitySection';

export function CheckinDetail({ entry }: { entry: ActivityEntry }) {
  const { post, activity } = entry;
  const { theme } = useTheme();
  const router = useRouter();
  const people = useVenuePeople(activity.place_id ?? null);
  const join = useJoinActivity();
  const cancel = useCancelJoin();
  const chat = useStartDirectConversation();
  const [requests, setRequests] = useState(false);
  const [showPost, setShowPost] = useState(false);
  const venue = activity.place_name || activity.place_label || 'Mekân belirtilmedi';
  const region = activityPlaceRegion(activity);
  const name = post.author_first_name || post.author_username;
  const image = post.media.find((item) => item.media_type === 'image');
  const cover =
    publicMediaUrl('place-media', activity.place_cover_path) ??
    publicMediaUrl('posts', image?.storage_path);
  const pending = activity.viewer_join_status === 'pending';
  const onError = () => Alert.alert('İşlem tamamlanamadı', 'Lütfen tekrar dene.');

  return (
    <View style={styles.detail}>
      <LinearGradient colors={venueGradient(venue)} style={styles.cover}>
        {cover ? (
          <AppImage source={{ uri: cover }} contentFit="cover" style={StyleSheet.absoluteFill} />
        ) : null}
        <LinearGradient
          colors={['rgba(5,14,22,0.32)', 'rgba(5,14,22,0.9)']}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.stamp}>
          <Ionicons name="location" color="#FFFFFF" size={14} />
          <AppText variant="label" color="#FFFFFF">
            {activity.is_active ? 'AKTİF CHECK-IN' : 'SONA ERDİ'}
          </AppText>
        </View>
        <View style={styles.headline}>
          <AppText variant="h2" color="#FFFFFF">
            {venue}
          </AppText>
          {region ? (
            <View style={styles.regionRow}>
              <Ionicons name="location-outline" size={13} color="rgba(255,255,255,0.85)" />
              <AppText variant="caption" color="rgba(255,255,255,0.85)">
                {region}
              </AppText>
            </View>
          ) : null}
          <View style={styles.row}>
            <Avatar size={30} name={name} uri={mediaPublicUrl('avatar', post.author_avatar_path)} />
            <AppText variant="label" color="#FFFFFF" style={styles.text}>
              {post.is_mine ? 'Sen' : name} · {formatRelativeTr(activity.created_at)}
            </AppText>
          </View>
        </View>
      </LinearGradient>

      <Card padding={16} style={styles.panel}>
        <AppText variant="h3">Buluşma planı</AppText>
        {activity.items.length > 0 ? (
          <View style={styles.tags}>
            {activity.items.map((item, index) => (
              <View
                key={`${item.label}-${index}`}
                style={[styles.tag, { backgroundColor: theme.colors.primarySoft }]}
              >
                <AppText variant="label" color="primaryDeep">
                  {[item.emoji, item.label].filter(Boolean).join(' ')}
                </AppText>
              </View>
            ))}
          </View>
        ) : null}
        {post.body ? <AppText variant="body">{post.body}</AppText> : null}
        {activity.is_active ? (
          post.is_mine ? (
            <Button
              label={`Katılım istekleri (${activity.pending_requests ?? 0})`}
              onPress={() => setRequests(true)}
            />
          ) : activity.viewer_join_status === 'accepted' ? (
            <Button
              label={`${name} ile mesajlaş`}
              loading={chat.isPending}
              onPress={() =>
                chat.mutate(post.author_id, {
                  onSuccess: ({ id }) => router.push(`/chat/${id}` as never),
                  onError,
                })
              }
            />
          ) : (
            <Button
              label={pending ? 'Katılım isteğini geri çek' : 'Katılım isteği gönder'}
              variant={pending ? 'secondary' : 'primary'}
              loading={join.isPending || cancel.isPending}
              onPress={() =>
                pending ? cancel.mutate(post.id, { onError }) : join.mutate(post.id, { onError })
              }
            />
          )
        ) : (
          <AppText variant="caption" color="textSecondary">
            Bu check-in artık katılıma açık değil.
          </AppText>
        )}
      </Card>

      <Card padding={16} style={styles.panel}>
        <AppText variant="h3">Kimler burada?</AppText>
        {!activity.place_id ? (
          <AppText variant="body" color="textSecondary">
            Bu check-in kayıtlı bir mekâna bağlı değil. Buradaki kişiler listelenemiyor.
          </AppText>
        ) : (
          <>
            {people.isError ? (
              <Button
                variant="outline"
                label="Kişiler yüklenemedi · Tekrar dene"
                onPress={() => void people.refetch()}
              />
            ) : people.isLoading || !people.data?.people.length ? (
              <AppText variant="body" color="textSecondary">
                {people.isLoading
                  ? 'Kişiler yükleniyor…'
                  : 'Şu anda bu mekânda görünür check-in yok.'}
              </AppText>
            ) : (
              <>
                <AppText variant="caption" color="textSecondary">
                  {people.data.active_now} kişi burada · Profili görmek için isme dokun.
                </AppText>
                {people.data.people.slice(0, 5).map((person) => {
                  const label = person.mine ? 'Sen' : person.first_name || person.username || 'Üye';
                  return (
                    <Pressable
                      key={person.post_id}
                      accessibilityRole="button"
                      disabled={!person.username}
                      onPress={() => router.push(`/profile/${person.username}` as never)}
                      style={styles.row}
                    >
                      <Avatar
                        size={40}
                        name={label}
                        uri={mediaPublicUrl('avatar', person.avatar_path)}
                      />
                      <View style={styles.text}>
                        <AppText variant="bodyStrong">{label}</AppText>
                        <AppText variant="caption" numberOfLines={1} color="textSecondary">
                          {person.items.map((item) => item.label).join(' · ') ||
                            formatRelativeTr(person.created_at)}
                        </AppText>
                      </View>
                      {person.username ? (
                        <Ionicons
                          name="chevron-forward"
                          size={16}
                          color={theme.colors.textTertiary}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </>
            )}
            <Button
              label="Mekânı ve tüm kişileri gör"
              variant="secondary"
              onPress={() => router.push(`/places/${activity.place_id}?tab=people` as never)}
            />
          </>
        )}
      </Card>
      <Button
        label={showPost ? 'Gönderiyi gizle' : 'Orijinal gönderiyi gör'}
        variant="ghost"
        onPress={() => setShowPost(!showPost)}
      />
      {showPost ? <PostCard post={post} detail /> : null}
      <JoinRequestsSheet entry={requests ? entry : null} onClose={() => setRequests(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  detail: { gap: 14, paddingVertical: 12 },
  cover: {
    minHeight: 210,
    justifyContent: 'space-between',
    gap: 32,
    borderRadius: 22,
    overflow: 'hidden',
    padding: 18,
  },
  stamp: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 8,
    backgroundColor: '#166953',
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  headline: { gap: 8 },
  regionRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  text: { flex: 1 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  panel: { gap: 12 },
});
