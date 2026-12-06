import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { ActionSheet, AppImage, AppText, GlassSheet, IconButton, Screen } from '@/components/ui';
import {
  useCapsCollectionMutations,
  useCapsCollections,
} from '@/features/caps/hooks/use-caps';
import type { CapsCollection } from '@/features/caps/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/** Kullanıcının caps koleksiyonları: liste + oluştur/düzenle/sil. */
export default function CapsCollectionsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const collections = useCapsCollections();
  const mutations = useCapsCollectionMutations();

  const [createOpen, setCreateOpen] = useState(false);
  const [menuItem, setMenuItem] = useState<CapsCollection | null>(null);
  const [renameItem, setRenameItem] = useState<CapsCollection | null>(null);
  const [name, setName] = useState('');
  const [isPublic, setIsPublic] = useState(false);

  const openMenu = (item: CapsCollection) => setMenuItem(item);

  const onMenuSelect = (key: string) => {
    const item = menuItem;
    setMenuItem(null);
    if (!item) {
      return;
    }
    if (key === 'rename') {
      setName(item.name);
      setIsPublic(item.is_public);
      setRenameItem(item);
    } else if (key === 'visibility') {
      mutations.update.mutate(
        { id: item.id, isPublic: !item.is_public },
        { onError: (error) => Alert.alert('Güncellenemedi', toMessage(error)) },
      );
    } else if (key === 'delete') {
      Alert.alert(
        'Koleksiyonu sil',
        `"${item.name}" koleksiyonu silinsin mi? İçindeki caps'ler silinmez.`,
        [
          { text: 'Vazgeç', style: 'cancel' },
          {
            text: 'Sil',
            style: 'destructive',
            onPress: () =>
              mutations.remove.mutate(item.id, {
                onError: (error) => Alert.alert('Silinemedi', toMessage(error)),
              }),
          },
        ],
      );
    }
  };

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <AppText variant="h3">Koleksiyonlarım</AppText>
        <IconButton
          name="add"
          accessibilityLabel="Yeni koleksiyon"
          variant="surface"
          size={20}
          onPress={() => {
            setName('');
            setIsPublic(false);
            setCreateOpen(true);
          }}
        />
      </View>

      <FlatList
        data={collections.data ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.name}
            onPress={() => router.push(`/caps/collections/${item.id}?name=${encodeURIComponent(item.name)}` as never)}
            onLongPress={() => {
              haptics.tap();
              openMenu(item);
            }}
            style={({ pressed }) => [
              styles.row,
              {
                backgroundColor: pressed ? theme.colors.surfaceMuted : theme.colors.surface,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <View
              style={[styles.cover, { backgroundColor: theme.colors.surfaceMuted }]}
            >
              {item.cover_path ? (
                <AppImage
                  source={{ uri: publicMediaUrl('caps', item.cover_path) ?? undefined }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              ) : (
                <Ionicons name="albums-outline" size={20} color={theme.colors.textTertiary} />
              )}
            </View>
            <View style={styles.rowText}>
              <AppText variant="label" numberOfLines={1}>
                {item.name}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {item.item_count} caps · {item.is_public ? 'Herkese açık' : 'Özel'}
              </AppText>
            </View>
            <IconButton
              name="ellipsis-horizontal"
              accessibilityLabel="Koleksiyon seçenekleri"
              variant="plain"
              size={18}
              onPress={() => openMenu(item)}
            />
          </Pressable>
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="albums-outline" size={30} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              Beğendiğin caps’leri koleksiyonlarda topla.
            </AppText>
          </View>
        }
      />

      {/* Oluştur */}
      <CollectionForm
        visible={createOpen}
        title="Yeni koleksiyon"
        name={name}
        setName={setName}
        isPublic={isPublic}
        setIsPublic={setIsPublic}
        saving={mutations.create.isPending}
        onClose={() => setCreateOpen(false)}
        onSave={() =>
          mutations.create.mutate(
            { name: name.trim(), isPublic },
            {
              onSuccess: () => {
                haptics.success();
                setCreateOpen(false);
              },
              onError: (error) => Alert.alert('Oluşturulamadı', toMessage(error)),
            },
          )
        }
      />

      {/* Yeniden adlandır */}
      <CollectionForm
        visible={Boolean(renameItem)}
        title="Koleksiyonu düzenle"
        name={name}
        setName={setName}
        isPublic={isPublic}
        setIsPublic={setIsPublic}
        saving={mutations.update.isPending}
        onClose={() => setRenameItem(null)}
        onSave={() => {
          if (!renameItem) {
            return;
          }
          mutations.update.mutate(
            { id: renameItem.id, name: name.trim(), isPublic },
            {
              onSuccess: () => {
                haptics.success();
                setRenameItem(null);
              },
              onError: (error) => Alert.alert('Kaydedilemedi', toMessage(error)),
            },
          );
        }}
      />

      {/* Satır menüsü */}
      <ActionSheet
        visible={Boolean(menuItem)}
        onClose={() => setMenuItem(null)}
        title={menuItem?.name}
        items={[
          { key: 'rename', label: 'Düzenle', icon: 'create-outline' },
          {
            key: 'visibility',
            label: menuItem?.is_public ? 'Özel yap' : 'Herkese açık yap',
            icon: menuItem?.is_public ? 'lock-closed-outline' : 'earth-outline',
          },
          {
            key: 'delete',
            label: 'Koleksiyonu sil',
            icon: 'trash-outline',
            destructive: true,
          },
        ]}
        onSelect={onMenuSelect}
      />
    </Screen>
  );
}

function CollectionForm({
  visible,
  title,
  name,
  setName,
  isPublic,
  setIsPublic,
  saving,
  onClose,
  onSave,
}: {
  visible: boolean;
  title: string;
  name: string;
  setName: (value: string) => void;
  isPublic: boolean;
  setIsPublic: (value: boolean) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const { theme } = useTheme();
  return (
    <GlassSheet visible={visible} onClose={onClose} title={title}>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Koleksiyon adı"
        placeholderTextColor={theme.colors.textTertiary}
        maxLength={60}
        style={[
          styles.input,
          {
            color: theme.colors.text,
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
          },
        ]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Herkese açık"
        onPress={() => {
          haptics.selection();
          setIsPublic(!isPublic);
        }}
        style={styles.publicRow}
      >
        <Ionicons
          name={isPublic ? 'earth-outline' : 'lock-closed-outline'}
          size={17}
          color={theme.colors.textSecondary}
        />
        <AppText variant="body" style={{ flex: 1 }}>
          {isPublic ? 'Herkese açık' : 'Özel'}
        </AppText>
        <Ionicons
          name={isPublic ? 'checkbox' : 'square-outline'}
          size={20}
          color={isPublic ? theme.colors.primary : theme.colors.textTertiary}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Kaydet"
        disabled={!name.trim() || saving}
        onPress={onSave}
        style={({ pressed }) => [
          styles.saveButton,
          {
            backgroundColor: theme.colors.primary,
            opacity: !name.trim() || saving ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <AppText variant="label" color="onPrimary">
          Kaydet
        </AppText>
      </Pressable>
    </GlassSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  list: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cover: {
    width: 52,
    height: 52,
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, gap: 2 },
  empty: { alignItems: 'center', gap: 12, paddingTop: 70, paddingHorizontal: 30 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
  },
  publicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  saveButton: { borderRadius: 12, alignItems: 'center', paddingVertical: 12 },
});
