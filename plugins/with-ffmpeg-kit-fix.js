// ffmpeg-kit-runtime duzeltmesi.
//
// Neden gerekli?
//   `ffmpeg-kit` projesi resmi olarak emekliye ayrildi ve onceden derlenmis
//   ikililer kaldirildi:
//   - iOS: `ffmpeg-kit-ios-https` pod'u
//     `github.com/arthenica/ffmpeg-kit/releases/download/v6.0/...zip`
//     adresinden iniyor; artik 404 donuyor ve `pod install` kiriliyor.
//   - Android: `com.arthenica:ffmpeg-kit-https:6.0` Maven Central'dan
//     kaldirildi; Gradle bagimlilik cozumlemesi basarisiz oluyor.
//
// Cozum:
//   - iOS: Podfile'a eklenen kucuk bir Ruby yamasi, Pod::Downloader
//     indirme adresini calisan bir aynaya (tsaekao/dayslip-build-mirrors,
//     birebir ayni xcframework zip'i) yonlendirir. Degisen tek sey URL;
//     podspec ve uretilen cerceveler ayni kalir.
//   - Android: Gradle dependency substitution ile kullanilamaz durumdaki
//     `com.arthenica:ffmpeg-kit-https` modulu, Maven Central'da yayinda
//     olan ve ayni `com.arthenica.ffmpegkit.*` Java API'sini tasiyan
//     `com.moizhassan.ffmpeg:ffmpeg-kit-16kb:6.1.1` ile degistirilir.
const {
  createRunOncePlugin,
  withPodfile,
  withProjectBuildGradle,
} = require('expo/config-plugins');

const IOS_PATCH_TAG = 'trabzone-ffmpeg-kit-ios-mirror';
const ANDROID_PATCH_TAG = 'trabzone-ffmpeg-kit-android-substitution';

const podfilePatch = `
# ${IOS_PATCH_TAG}
# ffmpeg-kit iOS xcframework ikilileri upstream'den kaldirildi (404).
# Indirme aninda URL'yi calisan aynaya cevirir; podspec degismez.
# Pod::Downloader.for_target, pod install sirasinda TUM http indirmelerinin
# girdigi tek fonksiyondur; Podfile eval edildiginde (indirmelerden once)
# yamalanir.
begin
  require 'cocoapods-downloader'
  module TrabzoneFFmpegKitMirror
    UPSTREAM = 'https://github.com/arthenica/ffmpeg-kit/releases/download/v6.0/'.freeze
    MIRROR   = 'https://github.com/tsaekao/dayslip-build-mirrors/releases/download/ffmpeg-kit-mirror-v6.0/'.freeze

    def for_target(target_path, options)
      if options.is_a?(Hash)
        options = options.dup
        key = options.key?(:http) ? :http : (options.key?('http') ? 'http' : nil)
        if key
          url = options[key]
          if url.is_a?(String) && url.start_with?(UPSTREAM)
            options[key] = MIRROR + url[UPSTREAM.length..-1]
            Pod::UI.puts "[${IOS_PATCH_TAG}] ffmpeg-kit -> #{options[key]}"
          end
        end
      end
      super
    end
  end
  Pod::Downloader.singleton_class.prepend(TrabzoneFFmpegKitMirror)
rescue => e
  Pod::UI.warn "[${IOS_PATCH_TAG}] patch uygulanamadi: #{e.message}"
end
`;

const gradlePatch = `
// ${ANDROID_PATCH_TAG}
// ffmpeg-kit Android AAR'i Maven Central'dan kaldirildi. Ayni
// com.arthenica.ffmpegkit.* API'sini tasiyan Maven Central'daki devam
// paketine yonlendirir.
allprojects {
  configurations.all {
    resolutionStrategy.dependencySubstitution {
      substitute(module('com.arthenica:ffmpeg-kit-https'))
        .using(module('com.moizhassan.ffmpeg:ffmpeg-kit-16kb:6.1.1'))
    }
  }
}
`;

function withFFmpegKitFix(config) {
  config = withPodfile(config, (cfg) => {
    if (!cfg.modResults.contents.includes(IOS_PATCH_TAG)) {
      cfg.modResults.contents += podfilePatch;
    }
    return cfg;
  });
  config = withProjectBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes(ANDROID_PATCH_TAG)) {
      cfg.modResults.contents += gradlePatch;
    }
    return cfg;
  });
  return config;
}

module.exports = createRunOncePlugin(withFFmpegKitFix, 'with-ffmpeg-kit-fix', '1.0.0');
