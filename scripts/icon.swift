import AppKit

// The app icon and native launch screens share the same vector artwork.
func rgb(_ hex:Int)->NSColor { .init(srgbRed:CGFloat(hex>>16)/255, green:CGFloat((hex>>8)&255)/255, blue:CGFloat(hex&255)/255, alpha:1) }
func shape(_ x: CGFloat,_ y:CGFloat,_ draw:(NSBezierPath)->Void,_ c1:Int,_ c2:Int) {
  let p = NSBezierPath(); p.move(to:.init(x:x,y:y)); draw(p); p.close()
  NSGradient(starting:rgb(c1), ending:rgb(c2))!.draw(in:p,angle:-55)
}

func drawMark() {
  shape(310,236,{ p in
    p.line(to:.init(x:310,y:786))
    p.curve(to:.init(x:410,y:844),controlPoint1:.init(x:310,y:840),controlPoint2:.init(x:366,y:870))
    p.line(to:.init(x:850,y:571))
    p.curve(to:.init(x:850,y:454),controlPoint1:.init(x:895,y:544),controlPoint2:.init(x:895,y:480))
    p.line(to:.init(x:410,y:180))
    p.curve(to:.init(x:310,y:236),controlPoint1:.init(x:366,y:155),controlPoint2:.init(x:310,y:180))
  },0xa8ffdf,0x26d2bf)
  shape(146,299,{p in
   p.curve(to:.init(x:570,y:599),controlPoint1:.init(x:339,y:329),controlPoint2:.init(x:417,y:566))
   p.curve(to:.init(x:852,y:453),controlPoint1:.init(x:686,y:624),controlPoint2:.init(x:754,y:482))
   p.line(to:.init(x:411,y:178))
   p.curve(to:.init(x:146,y:299),controlPoint1:.init(x:295,y:114),controlPoint2:.init(x:198,y:203))
  },0x5e9cfe,0x3370db)
  rgb(0xffdc95).setFill()
  NSBezierPath(ovalIn:NSRect(x:422,y:603,width:110,height:110)).fill()
}
func render(points: Int, scale: CGFloat, to path: String, draw: () -> Void) throws {
  let pixels = Int(CGFloat(points) * scale)
  let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  let context = NSGraphicsContext(bitmapImageRep: bitmap)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = context
  context.cgContext.scaleBy(x: scale, y: scale)
  draw()
  NSGraphicsContext.restoreGraphicsState()
  let url = URL(fileURLWithPath: path)
  try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
  try bitmap.representation(using: .png, properties: [:])!.write(to: url, options: .atomic)
}

func drawLaunchLogo() {
  // Keep the full mark and name inside Android's centered 192dp safe circle.
  let context = NSGraphicsContext.current!.cgContext
  context.saveGState()
  context.translateBy(x: 78, y: 105)
  context.scaleBy(x: 132 / 1024, y: 132 / 1024)
  drawMark()
  context.restoreGState()
  let font = NSFont(name: "PingFangSC-Semibold", size: 27) ?? NSFont.boldSystemFont(ofSize: 27)
  let wordmark = NSAttributedString(string: "映屿", attributes: [
    .font: font, .foregroundColor: rgb(0xf1f5fc), .kern: 4.0
  ])
  wordmark.draw(at: CGPoint(x: 144 - (wordmark.size().width - 4) / 2, y: 67))
}

if CommandLine.arguments.contains("--splash") {
  try render(points: 288, scale: 4, to: "assets/splash.png", draw: drawLaunchLogo)
  for scale in 1...3 {
    let path = "ios/app/Images.xcassets/SplashScreenLogo.imageset/Logo@" + String(scale) + "x.png"
    try render(points: 288, scale: CGFloat(scale), to: path, draw: drawLaunchLogo)
  }
  let densities: [(String, CGFloat)] = [("mdpi", 1), ("hdpi", 1.5), ("xhdpi", 2), ("xxhdpi", 3), ("xxxhdpi", 4)]
  for (name, scale) in densities {
    let path = "android/app/src/main/res/drawable-" + name + "/splashscreen_logo.png"
    try render(points: 288, scale: scale, to: path, draw: drawLaunchLogo)
  }
} else {
  try render(points: 1024, scale: 1, to: "assets/icon.png") {
    NSGradient(starting: rgb(0x163b45), ending: rgb(0x0a1424))!.draw(
      in: NSRect(x: 0, y: 0, width: 1024, height: 1024), angle: -76)
    drawMark()
  }
}
