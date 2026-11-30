-- =====================================================================
-- 0259 — İçerik/Telif Politikası + Haber Editoryal Politikası + Koşullar v3
--
-- * 'telif-ve-icerik': FSEK/5651 uyumlu bildirim-karşı bildirim-takedown
--   usulü, tekrar ihlal ve aracı sağlayıcı (safe harbor) hükümleri.
-- * 'haber-editoryal': AI haber merkezinin kurumsal editoryal standartları
--   (doğrulama, özgün metin, kaynak şeffaflığı, görsel lisansı, düzeltme).
-- * 'terms' v3: fikri mülkiyet genişletmesi, platform içeriği lisansı,
--   AI içerik hükmü ve ihlalden doğan tazminat maddesi. Yeni sürüm zorunlu
--   kabul gerektirdiği için kullanıcılar bir kez güncel koşulları onaylar.
-- =====================================================================

set search_path = public, extensions;

insert into public.safety_policy_versions (
  slug, version, locale, doc_type, title, summary, body_md,
  is_published, requires_acceptance, requires_reacceptance,
  change_summary, published_at, effective_at
) values
(
  'telif-ve-icerik',
  1,
  'tr',
  'policy',
  'Trabzone İçerik ve Telif Hakları Politikası',
  'Kullanıcı içerikleri ve Platform içeriği için telif kuralları; hak sahiplerinin bildirim kanalı, inceleme-kaldırma usulü, karşı bildirim ve tekrar ihlal hükümleri.',
  $policy$# Trabzone İçerik ve Telif Hakları Politikası

**Sürüm:** 1.0 · **Yürürlük:** 29 Kasım 2026

Bu politika; Trabzone platformunda ("Platform") paylaşılan kullanıcı içeriklerinin, Platform tarafından üretilen içeriklerin ve telif hakkı sahiplerinin haklarının nasıl korunduğunu açıklar. Platformun genel kullanım koşulları Kullanım Koşulları'nda, haber içeriklerine ilişkin editoryal ilkeler Haber Yayın İlkeleri ve Editoryal Politikası'nda düzenlenmiştir.

## 1. Amaç ve kapsam

Trabzone; kullanıcıların özgün içerik üretmesini, telif haklarına saygı göstermesini ve hak sahiplerinin hızlı, etkili bir bildirim kanalına sahip olmasını amaçlar. Bu politika; telif hakkı, marka hakkı ve diğer fikri mülkiyet haklarının korunmasına ilişkin Platform genelinde geçerli kuralları belirler.

## 2. Kullanıcı içerikleri ve sınırlı kullanım izni

- Kullanıcıların paylaştığı içeriklerin hakları kendilerine aittir; Trabzone bu içerikler üzerinde mülkiyet hakkı iddia etmez.
- İçerik paylaşımıyla birlikte Platforma; içeriği hizmet içinde göstermek, önbelleğe almak, güvenlik ve moderasyon incelemesi yapmak ve hizmeti sunmak için gerekli **sınırlı, dünya çapında, ücretsiz, münhasır olmayan ve devredilemez** kullanım izni verilir. Bu iznin kapsamı Kullanım Koşulları madde 5 ile sınırlıdır.
- İzinsiz telifli materyal, başkasının fotoğrafı, videosu, metni, logosu veya marka unsuru paylaşmak yasaktır. Kullanıcı, yüklediği içeriğin haklarına sahip olduğunu veya gerekli izinleri aldığını beyan eder.

## 3. Platform içeriği ve alıntılama

- Trabzone adı, logosu, arayüz tasarımı, yazılımı, marka unsurları ve Platform tarafından üretilen özgün içerikler (haber metinleri, görseller, derlemeler, veritabanları) Trabzone'a aittir.
- Platform içeriği **yalnızca kısa alıntı ve kaynak linki** şeklinde paylaşılabilir; alıntı içeriğin özünü ikame etmemeli, ticarî amaçla toplu kopyalanmamalı ve kaynağa (Platforma) atıf içermelidir.
- Toplu kopyalama, yeniden yayınlama, veri kazıma ve ticari kullanım yazılı izin gerektirir.

## 4. Yasaklı telifli materyal

- Telif hakkı korunan eserin, tamamının veya esaslı bir kısmının izinsiz kopyası, uyarlaması veya dağıtımı Platformda yer alamaz.
- Telif hakkı ihlali oluşturabilecek şüpheli içerikler, hak sahibinden veya üçüncü kişilerden gelen geçerli bildirimle kaldırılır.
- Kullanıcıların birbirini takip etmesi, beğenmesi ve içerik paylaşması telif muafiyeti sağlamaz; her paylaşımın arkasında hak sahipliği veya lisans bulunması gerekir.

## 5. Telif hakkı ihlali bildirimi

Telif hakkı sahipleri veya yetkili temsilcileri ihlalleri aşağıdaki kanaldan bildirebilir:

- **E-posta:** support@litxtech.com (konu: "Telif Hakkı Bildirimi")
- **Uygulama içi:** Trabzone &gt; Destek &gt; yeni talep &gt; kategori: "Telif / Fikri Mülkiyet"

Geçerli bir bildirimde şu bilgiler yer almalıdır:

- Eserin veya hakkın tanımı ve sahipliği (varsa tescil/tescil dışı kanıt).
- İhlal edildiğini düşündüğünüz Platform içeriğinin URL'si veya açık tanımı.
- Bildirimi yapanın hak sahibi veya yetkili temsilci olduğuna dair beyan.
- Bildirimdeki bilgilerin doğru olduğuna dair iyi niyet beyanı.
- İletişim bilgileri (ad, e-posta, adres) ve fiziksel ya da elektronik imza.

## 6. İnceleme ve kaldırma süreci

- Geçerli telif bildirimleri öncelikli kuyruğa alınır ve makul süre içinde (hedef: 24–72 saat) incelenir.
- Hak ihlali doğrulandığında ilgili içerik kaldırılır veya erişimi engellenir; içerik sahibi bilgilendirilir ve varsa karşı bildirim hakkı açıklanır.
- Acil ve bariz ihlallerde (ör. tam film/kitap/müzik eseri yüklemeleri) içerik inceleme tamamlanmadan önce de geçici olarak engellenebilir.
- Kaldırılan içerik hakkında Platform, yasal zorunluluklar saklı kalmak üzere kayıtları sınırlı süreyle tutabilir.

## 7. Karşı bildirim (counter-notice)

İçeriği kaldırılan kullanıcı, içeriğin hata sonucu kaldırıldığına veya kullanım izni bulunduğuna inanıyorsa Destek Merkezi üzerinden karşı bildirim gönderebilir. Karşı bildirimde; içeriğin tanımı, kaldırılma gerekçesine itiraz, doğruluk beyanı ve iletişim bilgileri yer almalıdır. Karşı bildirim hak sahibine iletilir; yasal süreç işletilirse Platform yasal yükümlülükler çerçevesinde hareket eder.

## 8. Tekrar eden ihlaller

- Tekrarlayan telif ihlallerinde hesap kısıtlanabilir, askıya alınabilir veya kalıcı olarak kapatılabilir.
- Birden fazla içerikte hak ihlali tespit edilen hesaplar, ilk ihlalde uyarı aldıktan sonra yaptırıma tabi tutulur.

## 9. Aracı hizmet sağlayıcı konumu

Trabzone; kullanıcılar tarafından sağlanan içerik için 5651 sayılı Kanun ve ilgili mevzuat çerçevesinde aracı hizmet sağlayıcı konumundadır. Platform, kendisine bildirilmeyen veya açıkça hukuka aykırı olmadığı anlaşılan içerikten sorumlu tutulamaz; ancak bildirim üzerine bu politikadaki usulü izler.

## 10. Yapay zekâ destekli içerik

- Platform, haber ve editoryal içeriklerde yapay zekâ destekli araçlar kullanabilir. Bu kullanım Haber Yayın İlkeleri ve Editoryal Politikası'nda açıklandığı şekilde editoryal denetimden geçer.
- Kullanıcılar, platform araçlarının ürettiği içeriklerden kendi paylaşımları için sorumludur; telifli eserin AI ile yeniden üretimi de bu politikanın kapsamındadır.

## 11. Değişiklikler ve iletişim

- Bu politika zaman zaman güncellenebilir; güncel sürüm her zaman bu sayfada yayımlanır.
- Telif bildirimleri ve sorular için support@litxtech.com adresi veya uygulama içi Destek Merkezi kullanılabilir.
$policy$,
  true,
  false,
  false,
  'İçerik ve Telif Hakları Politikası ilk kez yayımlandı.',
  now(),
  now()
),
(
  'haber-editoryal',
  1,
  'tr',
  'policy',
  'Trabzone Haber Yayın İlkeleri ve Editoryal Politikası',
  'Haber Merkezi doğrulama standardı, özgün içerik ilkesi, kaynak şeffaflığı, yapay zekâ kullanımı, görsel hakları, düzeltme ve yanıt hakkı kuralları.',
  $policy$# Trabzone Haber Yayın İlkeleri ve Editoryal Politikası

**Sürüm:** 1.0 · **Yürürlük:** 29 Kasım 2026

Bu politika; Trabzone Haber Merkezi'nin ("Haber Merkezi") haber üretim, doğrulama, yayın ve düzeltme süreçlerini düzenleyen kurumsal editoryal standartları içerir. Amacımız; Trabzon ve Karadeniz bölgesine dair haberleri **doğru, tarafsız, şeffaf ve hukuka uygun** biçimde sunmaktır.

## 1. Editoryal bağımsızlık ve amaç

- Haber Merkezi, editoryal açıdan bağımsızdır; reklamverenler, kullanıcılar veya üçüncü taraflar haber içeriğine müdahale edemez.
- Haberler bilgilendirme amaçlıdır; yatırım, hukuki, sağlık veya resmî tavsiye niteliği taşımaz. Resmî kurum açıklamaları ve birincil kaynaklar her zaman esastır.
- Platform, haberlerin doğruluğu için elinden gelen özeni gösterir ancak resmî kaynaklarda yer alan bilgilerin sonradan değişmesinden doğabilecek durumlardan sorumlu tutulamaz.

## 2. Doğruluk ve doğrulama standardı

- Bir haberin yayınlanabilmesi için iddialar **mümkün olduğunda en az iki bağımsız kaynaktan** veya resmî/birincil kaynaktan doğrulanır.
- Tek kaynakla doğrulanamayan bilgiler "iddia edildi", "bildirildi" gibi ifadelerle verilir; kesinleşmemiş bilgi kesinmiş gibi sunulmaz.
- Doğrulanamayan, çelişkili veya asılsız içerik yayınlanmaz veya yayından kaldırılır.
- Otomatik sistemler (yapay zekâ pipeline'ı) ilk elemeyi yapar; nihai yayın kararı editoryal kalite ve doğrulama kapılarını geçen içerikler için verilir.

## 3. Özgün içerik ilkesi

- Trabzone, başka haber sitelerinin metinlerini kopyalamaz. RSS ve diğer kaynaklar **keşif ve doğrulama** amaçlı kullanılır.
- Her haber; özgün başlık, özgün anlatım ve editoryal sentezle yazılır. Kaynak metinden yalnızca kısa alıntılar (gerekli hallerde) kullanılır ve kaynak gösterilir.
- Benzer haberlerin farklı kaynaklarda yer alması tek haberde birleştirilir; aynı olay için mükerrer haber üretilmez.

## 4. Kaynak şeffaflığı

- Her haberin altında kaynak kuruluş adı, resmî bağlantı ve kaynak yayın tarihi gösterilir.
- Resmî kaynaklar (valilik, belediye, bakanlık, kurum açıklamaları, resmî gazeteler) üçüncü taraf aktarımlara tercih edilir.
- Kaynak göstermek telif hakkı izni yerine geçmez; kullanılan içerik ve görsellerin telif durumları ayrıca kontrol edilir.

## 5. Yapay zekâ kullanımı

- Haber taslakları yapay zekâ (DeepSeek) destekli sistemler tarafından hazırlanabilir; tüm taslaklar editoryal doğrulama, telif kontrolü ve kalite kapılarını geçmeden yayınlanmaz.
- Otomatik yayın yalnızca düşük riskli, doğrulaması yeterli içeriklere uygulanır; siyaset, seçim, sağlık, finans, suç ve kaza gibi yüksek riskli kategoriler insan incelemesi gerektirir.
- Yapay zekâ ile üretilen **temsili görseller** kullanıldığında bu durum açıkça etiketlenir. Gerçek bir olayı yanlış gösteren, dezenformasyon riski taşıyan yapay görseller kullanılmaz.

## 6. Görsel hakları

- Haber görselleri yalnızca şu kaynaklardan seçilir: Trabzone fotoğraf arşivi, açık kullanım lisansına (CC0, CC BY, CC BY-SA vb.) sahip görseller ve telif durumu temizlenen arşiv görselleri.
- Kaynak haber sitesinden doğrudan fotoğraf alınmaz; görselin kaynağı ve lisansı haber sayfasında belirtilebilir.
- Gerçek kişilerin ve olayların izinsiz veya yanlış temsil eden görselleri kullanılmaz.

## 7. Düzeltme ve yanıt hakkı

- Yanlış veya eksik bilgi tespit edildiğinde haber **görünür düzeltme notuyla** güncellenir ve düzeltme tarihi kaydedilir.
- Haberde adı geçen kişi veya kurum, ilgili habere ilişkin açıklama/yanıt hakkını Destek Merkezi üzerinden kullanabilir; Platform yanıtı değerlendirme sürecinde tarafsız davranır.
- Ciddi hatalarda haber yayından kaldırılabilir ve düzeltme arşivi kaydı tutulur.

## 8. Riskli içerik kategorileri

Aşağıdaki konular insan editoryal incelemesi olmadan otomatik yayınlanmaz:

- Siyasi parti, seçim, anket ve kamuoyu araştırmaları.
- Sağlık, ilaç ve tıbbi tavsiye içeren haberler.
- Finans, yatırım ve borsa yorumları.
- Suç, kaza, yangın ve can güvenliği olayları.
- Çocuklar, istismar ve hassas toplumsal konular.

## 9. Reklam ve ticari içerik ayrımı

- Haber içeriği ile sponsorlu/paid içerik açıkça ayrılır; sponsorluk ilişkisi varsa belirtilir.
- Haber metni içinde gizli reklam veya yönlendirme bulunmaz.

## 10. Telif ve kaldırma

- Haberlerde telif hakkı ihlali iddiası İçerik ve Telif Hakları Politikası'ndaki bildirim kanallarından iletilir.
- Haklı telif bildiriminde ilgili haber veya görsel ivedilikle kaldırılır/düzeltilir.
- Kullanıcı tarafından oluşturulan haber paylaşımları da aynı telif kurallarına tabidir.

## 11. Şeffaflık ve hesap verebilirlik

- Haber Merkezi kurumsal kimliğiyle yayın yapar; sorumlu yayıncı olarak Platformun resmi iletişim kanalları geçerlidir.
- Editoryal ilkelerdeki önemli değişiklikler bu sayfada yayımlanır.
- Haber içeriğiyle ilgili geri bildirim ve itirazlar Destek Merkezi veya support@litxtech.com üzerinden iletilebilir.
$policy$,
  true,
  false,
  false,
  'Haber Editoryal Politikası ilk kez yayımlandı.',
  now(),
  now()
),
(
  'terms',
  3,
  'tr',
  'contract',
  'Trabzone Kullanım Koşulları',
  'Platform kullanım şartları, kullanıcı yükümlülükleri, içerik lisansı, fikri mülkiyet, sorumluluk ve uyuşmazlık hükümleri.',
  $policy$
# Trabzone Kullanım Koşulları

**Sürüm:** 3.0 · **Yürürlük:** 29 Kasım 2026

Bu Kullanım Koşulları ("Koşullar"), Trabzone mobil uygulamaları, web sitesi ve bunlara bağlı dijital hizmetlerin ("Platform") kullanımını düzenler. Platformu kullanmadan önce bu Koşulları okumanız gerekir. Hesap oluşturarak, oturum açarak veya Platformu kullanmaya devam ederek bu Koşulları kabul etmiş olursunuz.

## 1. Taraflar, tanımlar ve kapsam

- **Trabzone:** Platformun markası ve dijital hizmetlerinin bütünüdür.
- **Hizmet Sağlayıcı:** Platformu işleten ve bu Koşullar kapsamında hizmet sunan taraftır. İşletmeci unvanı, tebligat adresi ve ticari kayıt bilgileri Platformun iletişim sayfasında ve yasal bildirimlerde yayımlanır.
- **Kullanıcı:** Platforma kayıt olan veya Platformu kullanan gerçek kişidir.
- **İçerik:** Metin, fotoğraf, video, ses, yorum, mesaj, ilan, işletme bilgisi, konum ve benzeri her türlü veri ve paylaşımdır.

Koşullar; sosyal akış, hikâyeler, Reels, mesajlaşma, sesli/görüntülü arama (etkin olduğu ölçüde), Marketplace, emlak ve araç ilanları, harita, işletme keşfi ve destek hizmetlerini kapsar. Bir özellik henüz etkin değilse bu Koşullar o özelliğe ilişkin bir taahhüt doğurmaz.

## 2. Hesap oluşturma ve hesap güvenliği

- Hesap oluştururken doğru, güncel ve size ait bilgiler vermelisiniz. Başkasının kimlik bilgilerini kullanamazsınız.
- Bir hesap yalnızca bir kişiye aittir. Hesabınızı başkasına devredemez, satamaz veya kiralayamazsınız.
- Şifrenizin, doğrulama kodlarınızın ve oturum bilgilerinizin gizliliğinden siz sorumlusunuz. Yetkisiz erişim fark ettiğinizde şifrenizi değiştirmeli ve destek ekibine bildirmelisiniz.
- Hesap kurtarma süreçlerinde kimliğinizi doğrulamak için makul ek kontroller uygulanabilir. Doğrulama tamamlanmadan hesap üzerinde değişiklik yapılmaz.
- Hesabınızı dilediğiniz zaman kapatabilir veya silebilirsiniz. Hesap silme, hesap dondurma ile aynı şey değildir; ayrıntılar Hesap ve Veri Silme Politikasında açıklanır.

## 3. Yaş ve uygunluk

- Platformu kullanmak için **en az 13 yaşında** olmanız gerekir. 13 yaşından küçük kişiler hesap oluşturamaz.
- 18 yaşından küçük kullanıcılar için daha kapalı gizlilik varsayılanları uygulanır. Mesajlaşma, arama, yorum ve konum paylaşımı gibi özellikler yaş grubuna göre sınırlandırılabilir.
- Yaşınızı yanlış beyan etmeniz halinde hesabınız kısıtlanabilir veya kapatılabilir. Gerekli hallerde veli onayı istenebilir.
- Platform, yürürlükteki mevzuata ve uygulama mağazası kurallarına uygun olarak yaş doğrulama ve çocuk güvenliği tedbirleri uygular.

## 4. Hizmetin kapsamı ve kullanım koşulları

- Platform; kullanıcıların profil oluşturmasına, içerik paylaşmasına, birbirini takip etmesine, mesajlaşmasına, keşfetmesine, harita ve işletmeleri görüntülemesine, ilan vermesine ve destek almasına imkân tanır.
- Bazı özellikler cihaz, ülke, yaş grubu, hesap durumu veya teknik yapılandırma nedeniyle kullanılamayabilir. Bir özelliğin sunulması, her zaman ve her cihazda sunulacağı anlamına gelmez.
- Platformu yalnızca hukuka uygun amaçlarla ve bu Koşullara uygun olarak kullanmalısınız.
- Platformun teknik altyapısını aşırı yükleyen, otomatik veri çeken, güvenlik önlemlerini aşmaya çalışan veya diğer kullanıcıların deneyimini bozan davranışlar yasaktır.

## 5. Kullanıcı içerikleri ve kullanım izni

- Paylaştığınız içeriklerin hakları size aittir. Trabzone, içerikleriniz üzerinde mülkiyet hakkı iddia etmez.
- İçerik paylaştığınızda Trabzone'a; içeriği Platform içinde göstermek, önbelleğe almak, küçük ölçekli kopyalar üretmek, güvenlik ve moderasyon incelemesi yapmak ve hizmeti sunmak için gereken **sınırlı, dünya çapında, ücretsiz, münhasır olmayan ve devredilemez** bir kullanım izni vermiş olursunuz.
- Bu izin, içeriği sildiğinizde makul teknik süre içinde sona erer. Yedeklerden ve güvenlik kayıtlarından tamamen kaldırılması ek süre alabilir.
- Başkasına ait telif hakkı, marka, kişilik hakkı veya özel hayatı ihlal eden içerik paylaşamazsınız. İzinsiz fotoğraf veya video yayınlayamazsınız.
- İçeriğiniz hakkında geçerli bir şikâyet veya hukuki talep alındığında içerik geçici olarak kaldırılabilir ve inceleme yapılır.
- Başkasının kişisel verilerini, iletişim bilgilerini veya özel hayatına ilişkin bilgileri rızası olmadan paylaşamazsınız.
- Platform tarafından üretilen haber, etkinlik ve editoryal içerikler Haber Yayın İlkeleri ve Editoryal Politikası'na tabidir. Bu içerikler bilgilendirme amaçlıdır; resmî kaynaklar esastır.
- Platform, kullanıcı içeriklerinde yapay zekâ destekli araçlar kullanabilir (otomatik çeviri, moderasyon, özet gibi). Yapay zekâ tarafından üretilen veya düzenlenen içerikler de bu Koşullar kapsamında değerlendirilir.

## 6. Yasaklı davranışlar

Aşağıdaki davranışlar kesinlikle yasaktır:

- Dolandırıcılık, sahte kampanya, yanıltıcı satış ve maddi menfaat sağlamaya yönelik aldatıcı davranışlar.
- Spam, istenmeyen toplu mesaj, otomatik hesap ve yönlendirme bağlantıları.
- Sahte hesap oluşturma, kimlik taklidi, başkası gibi davranma.
- Taciz, zorbalık, tehdit, sindirme ve ısrarlı istenmeyen iletişim.
- Nefret söylemi, ayrımcılık, şiddet çağrısı ve terör propagandası.
- Çocukların cinsel istismarı ve sömürüsü, çocuklara yönelik uygunsuz iletişim veya kandırma (grooming).
- İzinsiz kişisel veri paylaşımı, özel bilgilerin ifşası, intikam pornografisi.
- Telif hakkı, marka hakkı ve diğer fikri mülkiyet haklarının ihlali.
- Yasa dışı ürün, hizmet, madde veya silah satışı; reçeteli ilaç ve benzeri kısıtlı ürünlerin izinsiz satışı.
- Platformun güvenlik sistemlerini, moderasyon araçlarını veya erişim kontrollerini kötüye kullanma.
- Başka bir kullanıcının hesabına izinsiz erişme veya erişmeye çalışma.

## 7. Marketplace kuralları

- İlan veren kullanıcı, ilanın doğru, güncel, kendisine ait veya satmaya yetkili olduğu bir ürün/hizmete ilişkin olmasından sorumludur.
- Platform içi ödeme altyapısı etkinleştirilmediği sürece Trabzone ödeme almaz, ödeme aracılığı yapmaz, kargo veya teslimat sürecinin tarafı değildir. Sipariş talepleri alıcı ile satıcı arasında iletişim kurulmasını sağlar.
- Ödeme altyapısı ileride etkinleştirilirse ödeme, iade, cayma ve uyuşmazlık süreçleri ayrıca duyurulur ve ilgili mevzuata uygun hale getirilir.
- Yasaklı ürün ve hizmetler, yanıltıcı fiyatlandırma, sahte ilan ve stokta olmayan ürün satışı yasaktır. Bu ilanlar kaldırılır ve hesap hakkında yaptırım uygulanabilir.
- Alıcı; ilanı, satıcıyı ve ürün koşullarını değerlendirmekle sorumludur. Taraflar arasındaki ticari uyuşmazlığın tarafı Trabzone değildir; Trabzone yalnızca topluluk kuralları kapsamında işlem yapar.

## 8. Emlak ve araç ilanları

- Emlak ve araç ilanı veren kullanıcı, ilan verme yetkisini ve beyan ettiği bilgilerin doğruluğunu garanti eder.
- Mevzuatın gerektirdiği hallerde ilan verenin kimliği, yetki belgesi ve ilan verme yetkisi doğrulanabilir. Doğrulanmayan ilanlar yayınlanmayabilir veya kaldırılabilir.
- Elektronik İlan Doğrulama Sistemi (EİDS) ve benzeri resmî doğrulama gereklilikleri, ilgili mevzuatın yürürlüğe girmesi halinde uygulanır.
- Yanıltıcı, mükerrer, başkasına ait veya yetkisiz emlak/araç ilanları kaldırılır.
- İlanlarda yer alan fiyat, konum, metrekare, model yılı ve benzeri bilgilerin doğruluğu ilan sahibinin sorumluluğundadır.

## 9. Harita, işletmeler ve konum

- Harita ve işletme bilgileri bilgilendirme amaçlıdır; doğruluğu garanti edilmez. İşletme sahipleri profillerini sahiplenebilir ve güncelleyebilir.
- İşletme profillerine yüklenen fotoğraf, video ve açıklamalar ilgili hak sahiplerinin izniyle yüklenmelidir.
- Kullanıcı yorumları kişisel görüşlerdir. Sahte yorum, karşılıklı puanlama anlaşması ve ticari manipülasyon yasaktır.
- Konum paylaşımı yalnızca kullanıcının açık izniyle ve seçtiği kapsamda çalışır. Konum verileri üçüncü kişilerle reklam amacıyla paylaşılmaz.

## 10. Moderasyon ve yaptırımlar

- İçerikler otomatik araçlar ve yetkili moderasyon ekibi tarafından incelenebilir.
- İhlal halinde içerik kaldırılabilir, görünürlük azaltılabilir, uyarı verilebilir, geçici kısıtlama uygulanabilir, hesap askıya alınabilir veya kalıcı olarak kapatılabilir.
- Çocuk güvenliği, şiddet ve acil tehlike içeren bildirimler öncelikli kuyrukta incelenir. Gerekli hallerde yetkili kamu kurumlarına hukuka uygun bildirim yapılır.
- Kullanıcı, kendisine uygulanan yaptırıma karşı destek merkezi üzerinden itiraz edebilir. İtirazlar yetkili ekip tarafından yeniden incelenir.
- Moderasyon kararları ve gerekçeleri, güvenlik ve hukuki yükümlülükler kapsamında sınırlı süreyle saklanır.

## 11. Fikri mülkiyet

Trabzone adı, logosu, arayüz tasarımı, yazılımı, marka unsurları ve Platform tarafından üretilen özgün içerikler (haber metinleri, görseller, derlemeler ve veritabanları) Trabzone'a aittir. Bu Koşullar size marka, yazılım, tasarım veya Platform içeriği üzerinde mülkiyet hakkı vermez.

Platform içeriğinin kısa alıntılanması ve kaynak gösterilerek link verilmesi; telif sahibinin haklarını ihlal etmeyecek, içeriğin özünü ikame etmeyecek ve kaynağa atıf içerecek şekilde serbesttir. Toplu kopyalama, yeniden yayınlama ve ticari kullanım yazılı izin gerektirir.

İzinsiz kopyalama, tersine mühendislik, çoğaltma ve ticari kullanım yasaktır. Telif ihlali bildirimleri ve kaldırma usulü İçerik ve Telif Hakları Politikası'nda düzenlenmiştir.

## 12. Hizmet değişiklikleri ve kesintiler

- Platform bakım, güncelleme, güvenlik veya altyapı nedenleriyle geçici olarak kullanılamayabilir.
- Özellikler eklenebilir, değiştirilebilir veya kaldırılabilir. Kullanıcı haklarını önemli ölçüde etkileyen değişikliklerde makul bildirim yapılır.
- Planlı bakım çalışmaları mümkün olduğunda önceden duyurulur.

## 13. Sorumluluk

- Platform "mevcut haliyle" sunulur. Kesintisiz, hatasız veya her cihazda eksiksiz çalışacağı garanti edilmez.
- Yürürlükteki hukukun izin verdiği ölçüde Trabzone; dolaylı zararlar, kâr kaybı, veri kaybı ve üçüncü kişilerin davranışlarından doğan zararlar için sorumlu tutulamaz.
- Bu hüküm, tüketici mevzuatından doğan ve sözleşmeyle sınırlandırılamayan haklarınızı etkilemez.
- Kullanıcıların birbirleriyle veya üçüncü kişilerle kurduğu iletişim ve yaptığı işlemlerden doğan uyuşmazlıklarda Trabzone, kendi topluluk kuralları kapsamında hareket eder; ticari uyuşmazlığın tarafı değildir.
- Kullanıcı, Platforma yüklediği içeriğin üçüncü kişilerin telif, marka, kişilik veya fikri mülkiyet haklarını ihlal etmemesinden sorumludur. Bu tür bir ihlalden doğan her türlü talep, zarar ve masrafta Trabzone'u tazmin etmeyi ve savunmayı kabul eder. Bu hüküm, tüketici mevzuatından doğan ve sözleşmeyle sınırlandırılamayan hakları etkilemez.

## 14. Hesap silme ve fesih

- Hesabınızı web sitesi veya uygulama üzerinden silebilirsiniz. Silme işlemi geri alınamaz.
- Hesap silindiğinde profil, gönderi, hikâye, Reels, yorum, beğeni, takip ilişkileri, ilanlar ve kullanıcı medyası hizmetten kaldırılır; yasal olarak saklanması gereken kayıtlar sınırlı süreyle tutulur.
- Koşulları ağır şekilde ihlal eden hesaplar, yasal yükümlülükler ve güvenlik gerekleri çerçevesinde kapatılabilir.

## 15. Uygulanacak hukuk ve uyuşmazlık

Bu Koşullar Türkiye Cumhuriyeti hukukuna tabidir. Uyuşmazlıklarda Türkiye'deki yetkili mahkemeler ve icra daireleri yetkilidir. Tüketici işlemlerinde tüketicinin yerleşim yerindeki tüketici hakem heyetleri ve tüketici mahkemelerinin yetkisi saklıdır. Kullanıcının vazgeçilemeyen yasal hakları korunur.

## 16. Değişiklikler ve iletişim

- Koşullar güncellenebilir. Yeni sürüm, sürüm numarası ve yürürlük tarihiyle birlikte yayımlanır.
- Hukuken yeniden kabul gerektiren değişikliklerde kullanıcıya bildirim yapılır ve yeni metin onayı istenir.
- Sorularınız için Destek Merkezi'ni kullanabilir veya support@litxtech.com adresine yazabilirsiniz.
$policy$,
  true,
  true,
  true,
  'Fikri mülkiyet ve platform içeriği lisansı genişletildi; AI içerik hükmü ve üçüncü kişi hakları ihlalinde tazminat maddesi eklendi.',
  now(),
  now()
)
on conflict (slug, locale, version) do nothing;
