# Run against an already installed Debug app on an isolated, booted simulator.
require 'xcodeproj'
require 'tmpdir'
require 'fileutils'

device = ARGV.fetch(0)
abort 'Pass a booted test simulator UDID' unless /\A[0-9A-Fa-f-]{36}\z/.match?(device)
def run!(*args)
  system(*args, exception: true)
end
run!('xcrun', 'simctl', 'get_app_container', device, 'app.lumi.video', 'app')

Dir.mktmpdir('lumi-playback') do |dir|
  Dir.chdir(dir) do
    %w[PlaybackExitUITest.swift PatternInput.h PatternInput.m].each do |name|
      FileUtils.cp(File.join(__dir__, name), '.')
    end
    run!(ENV.fetch('FFMPEG', 'ffmpeg'), '-loglevel', 'error', '-f', 'lavfi', '-i',
         'testsrc2=s=1280x720:r=30', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
         '-t', '20', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
         '-c:a', 'aac', '-movflags', 'faststart', 'mid.mp4')
    project = Xcodeproj::Project.new('PlaybackExit.xcodeproj')
    target = project.new_target(:ui_test_bundle, 'PlaybackExit', :ios, '16.4')
    target.add_file_references(%w[PlaybackExitUITest.swift PatternInput.m].map { |name| project.main_group.new_file(name) })
    target.resources_build_phase.add_file_reference(project.main_group.new_file('mid.mp4'))
    target.build_configurations.each do |config|
      config.build_settings.merge!('PRODUCT_BUNDLE_IDENTIFIER' => 'app.lumi.video.exit-test',
                                   'GENERATE_INFOPLIST_FILE' => 'YES', 'SWIFT_VERSION' => '5.0',
                                   'SWIFT_OBJC_BRIDGING_HEADER' => 'PatternInput.h',
                                   'TARGETED_DEVICE_FAMILY' => '1')
    end
    project.save
    scheme = Xcodeproj::XCScheme.new
    scheme.add_build_target(target)
    scheme.add_test_target(target)
    scheme.save_as(project.path, 'PlaybackExit', true)

    start = Time.now.strftime('%F %T')
    run!('xcodebuild', '-project', project.path.to_s, '-scheme', 'PlaybackExit',
         '-destination', "platform=iOS Simulator,id=#{device}", '-derivedDataPath', 'build',
         '-parallel-testing-enabled', 'NO', 'CODE_SIGNING_ALLOWED=NO', 'test')
    log = IO.popen(['xcrun', 'simctl', 'spawn', device, 'log', 'show', '--style', 'compact',
                    '--start', start, '--predicate', 'process == "app" AND eventMessage CONTAINS "[LumiVLC]"'], &:read)
    opened = log.scan(/\[LumiVLC\] opened/).size
    released = log.scan(/\[LumiVLC\] audio released on worker/).size
    abort "Unexpected VLC cleanup (#{released}/#{opened})" unless
      opened >= 16 && opened == released && !log.include?('audio released on main')
    puts "PASS • #{released} VLC audio objects released off the main thread"
  end
end
