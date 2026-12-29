Pod::Spec.new do |s|
  s.name = 'LumiMedia'
  s.version = '1.0.0'
  s.summary = 'On-device media library, VLC player and local network transfer'
  s.license = 'Proprietary'
  s.author = 'Lumi'
  s.homepage = 'https://example.invalid/lumi'
  s.source = { :git => 'https://example.invalid/lumi.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'MobileVLCKit', '3.7.5'
  s.source_files = '**/*.swift'
end
