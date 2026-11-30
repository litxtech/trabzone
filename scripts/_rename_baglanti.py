# -*- coding: utf-8 -*-
import io

def patch(path, pairs):
    s = io.open(path, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, f'{path}: NOT FOUND -> {old[:60]}'
        s = s.replace(old, new)
    io.open(path, 'w', encoding='utf-8').write(s)
    print('ok', path)

# 1) settings/friends.tsx
patch('src/app/settings/friends.tsx', [
    ('title="Arkadaşlıklar"', 'title="Bağlantılar"'),
    ('Şu an bekleyen arkadaşlık isteğin yok.', 'Şu an bekleyen bağlantı isteğin yok.'),
    ('<AppText variant="h3">Arkadaşlarım</AppText>', '<AppText variant="h3">Bağlantılarım</AppText>'),
    ('Henüz arkadaşın yok. İstek gönderdiğinde burada listelenir.', 'Henüz bağlantın yok. İstek gönderdiğinde burada listelenir.'),
    ('arkadaşlıktan çıkar', 'bağlantıdan çıkar'),
])

# 2) profile/[username].tsx
patch('src/app/(app)/profile/[username].tsx', [
    ('Arkadaşsın', 'Bağlantısınız'),
    ('label="Arkadaş ekle"', 'label="Bağlantı kur"'),
    ('Bu kullanıcı arkadaşlık isteklerini kapatmış.', 'Bu kullanıcı bağlantı isteklerini kapatmış.'),
    ('accessibilityLabel="Arkadaşlık isteğini reddet"', 'accessibilityLabel="Bağlantı isteğini reddet"'),
    ('<Stat value={friendCount.data ?? 0} label="Arkadaş" />', '<Stat value={friendCount.data ?? 0} label="Bağlantı" />'),
])

# 3) ProfileContentTabs.tsx
patch('src/features/profile/components/ProfileContentTabs.tsx', [
    ("{ key: 'friends', label: 'Arkadaşlar', icon: 'people-outline' }", "{ key: 'friends', label: 'Bağlantılar', icon: 'people-outline' }"),
    ('Arkadaş listesi yüklenemedi.', 'Bağlantı listesi yüklenemedi.'),
    ("{isOwner ? 'Henüz arkadaşın yok' : 'Henüz arkadaş yok'}", "{isOwner ? 'Henüz bağlantın yok' : 'Henüz bağlantı yok'}"),
    ("? 'Profillerden arkadaşlık isteği gönder; kabul edenler burada listelenir.'", "? 'Profillerden bağlantı isteği gönder; kabul edenler burada listelenir.'"),
    ("                      Arkadaş\n", "                      Bağlantı\n"),
])

# 4) (tabs)/profile.tsx
patch('src/app/(app)/(tabs)/profile.tsx', [
    ('bekleyen arkadaşlık isteği', 'bekleyen bağlantı isteği'),
])

# 5) settings/index.tsx
patch('src/app/settings/index.tsx', [
    ('label="Arkadaşlıklar"', 'label="Bağlantılar"'),
])

# 6) settings/privacy.tsx
patch('src/app/settings/privacy.tsx', [
    ("label: 'Yalnızca arkadaşlarım'", "label: 'Yalnızca bağlantılarım'"),
    ("hint: 'Profilin yalnızca arkadaşlık isteğini kabul ettiklerine görünür.'", "hint: 'Profilin yalnızca bağlantı isteğini kabul ettiklerine görünür.'"),
    ("{ value: 'friends', label: 'Arkadaşlarım', hint: 'Yalnızca arkadaşların mesaj gönderebilir.' }", "{ value: 'friends', label: 'Bağlantılarım', hint: 'Yalnızca bağlantıların mesaj gönderebilir.' }"),
    ('label="Arkadaşlık istekleri"', 'label="Bağlantı istekleri"'),
    ('description="Kapalıyken kimse sana arkadaşlık isteği gönderemez."', 'description="Kapalıyken kimse sana bağlantı isteği gönderemez."'),
    ('description="Arkadaş önerilerinde ve aramalarda listelenirsin."', 'description="Bağlantı önerilerinde ve aramalarda listelenirsin."'),
])

# 7) DrawerMenu.tsx
patch('src/components/navigation/DrawerMenu.tsx', [
    ('hint="Arkadaşlar · Yolculuk · Mekân"', 'hint="Bağlantılar · Yolculuk · Mekân"'),
])

# 8) search.tsx
patch('src/app/(app)/search.tsx', [
    ("hint: 'Arkadaşlar · Mekân · Yolculuk'", "hint: 'Bağlantılar · Mekân · Yolculuk'"),
])

# 9) MapFriendsSheet.tsx
patch('src/features/map/components/MapFriendsSheet.tsx', [
    ('Yalnızca konum paylaşan arkadaşlar haritada görünür;', 'Yalnızca konum paylaşan bağlantılar haritada görünür;'),
    ("title={selectable ? 'Kimler görebilir?' : 'Haritadaki arkadaşlar'}", "title={selectable ? 'Kimler görebilir?' : 'Haritadaki bağlantılar'}"),
    (': \'Hayalet modundaki arkadaşlar haritada görünmez\'', ": 'Hayalet modundaki bağlantılar haritada görünmez'"),
    ('Arkadaşlar yükleniyor…', 'Bağlantılar yükleniyor…'),
    ('Henüz arkadaşın yok. Arkadaş ekledikçe konum paylaşımı izni ayrıca sorulur.', 'Henüz bağlantın yok. Bağlantı kurdukça konum paylaşımı izni ayrıca sorulur.'),
    ('Arkadaş olmak otomatik GPS paylaşımı anlamına gelmez.', 'Bağlantı kurmak otomatik GPS paylaşımı anlamına gelmez.'),
])

# 10) ActivitySection.tsx
patch('src/features/activity/components/ActivitySection.tsx', [
    ("{ key: 'friends', label: 'Arkadaşlarım' }", "{ key: 'friends', label: 'Bağlantılarım' }"),
])

# 11) checkin.tsx
patch('src/app/(app)/(tabs)/checkin.tsx', [
    ('{v.friends_here} arkadaş burada', '{v.friends_here} bağlantı burada'),
    ("rail('Arkadaşlarının olduğu mekânlar'", "rail('Bağlantılarının olduğu mekânlar'"),
    ("{ key: 'followers', label: 'Takipçiler' }", "{ key: 'followers', label: 'Bağlantılar' }"),
])

# 12) compose/post.tsx
patch('src/app/(app)/compose/post.tsx', [
    ('Çocuk Hesabı: Gönderilerin yalnızca arkadaşların tarafından görülebilir.', 'Çocuk Hesabı: Gönderilerin yalnızca bağlantıların tarafından görülebilir.'),
    ("{ key: 'followers', label: 'Arkadaşlar', icon: 'people-outline' }", "{ key: 'followers', label: 'Bağlantılar', icon: 'people-outline' }"),
    ("{ key: 'followers', label: 'Takipçiler', icon: 'people-outline' }", "{ key: 'followers', label: 'Bağlantılar', icon: 'people-outline' }"),
])

# 13) compose/reel.tsx
patch('src/app/(app)/compose/reel.tsx', [
    ('Çocuk Hesabı: Reels yalnızca arkadaşlarına görünür', 'Çocuk Hesabı: Reels yalnızca bağlantılarına görünür'),
    ('takipçilerini konuya dahil et', 'bağlantılarını konuya dahil et'),
])

# 14) compose/video.tsx
patch('src/app/(app)/compose/video.tsx', [
    ("{ key: 'followers', label: 'Takipçiler', hint: 'Yalnızca seni takip edenler' }", "{ key: 'followers', label: 'Bağlantılar', hint: 'Yalnızca bağlantıların' }"),
])

# 15) video-manage.tsx
patch('src/app/(app)/video-manage.tsx', [
    ("v === 'followers' ? 'Takipçiler'", "v === 'followers' ? 'Bağlantılar'"),
])

# 16) map/index.tsx
patch('src/app/(app)/map/index.tsx', [
    (": 'Arkadaşlar';", ": 'Bağlantılar';"),
])

# 17) social-service.ts hata metni
patch('src/features/profile/services/social-service.ts', [
    ('Bu kişi şu anda arkadaşlık isteği kabul etmiyor.', 'Bu kişi şu anda bağlantı isteği kabul etmiyor.'),
])

# 18) discover.tsx — takip butonu -> bağlantı kur
patch('src/app/(app)/discover.tsx', [
    ("accessibilityLabel={isFollowing ? 'Takibi bırak' : 'Takip et'}", "accessibilityLabel={isFollowing ? 'Bağlantıyı kaldır' : 'Bağlantı kur'}"),
    ("{isFollowing ? 'Takip' : 'Takip et'}", "{isFollowing ? 'Bağlantı' : 'Bağlantı kur'}"),
])

# 19) video/[id].tsx — takip butonu -> bağlantı kur
patch('src/app/(app)/video/[id].tsx', [
    ("accessibilityLabel={detail.following_author ? 'Takibi bırak' : 'Takip et'}", "accessibilityLabel={detail.following_author ? 'Bağlantıyı kaldır' : 'Bağlantı kur'}"),
    ("{detail.following_author ? 'Takip ediliyor' : 'Takip et'}", "{detail.following_author ? 'Bağlantı kuruldu' : 'Bağlantı kur'}"),
])

# 20) ProfilePreviewSheet.tsx — takip butonu
s = io.open('src/features/profile/components/ProfilePreviewSheet.tsx', encoding='utf-8').read()
import re
for m in re.finditer(r'Takip[^<\'"]*', s):
    print('PP:', m.group(0))

print('ALL DONE')
