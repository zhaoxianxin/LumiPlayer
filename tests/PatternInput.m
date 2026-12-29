// Simulator UI runner only. A single straight XCUI drag cannot cover four
// distinct grid dots. Submit one continuous multi-segment gesture instead.
#import "PatternInput.h"
#import <UIKit/UIKit.h>

@interface NSObject (TestTouchPath)
- (instancetype)initForTouchAtPoint:(CGPoint)point offset:(NSTimeInterval)offset;
- (void)moveToPoint:(CGPoint)point atOffset:(NSTimeInterval)offset;
- (void)liftUpAtOffset:(NSTimeInterval)offset;
- (instancetype)initWithName:(NSString *)name interfaceOrientation:(NSInteger)orientation;
- (void)addPointerEventPath:(id)path;
+ (id)sharedSession;
- (void)synthesizeEvent:(id)record completion:(void (^)(BOOL, NSError *))block;
@end

@implementation XCTestCase (PatternInput)
- (void)drawTestPatternInApp:(XCUIApplication *)app {
  XCUIElement *grid = [[[app descendantsMatchingType:XCUIElementTypeAny]
                         matchingIdentifier:@"gesture-grid"] firstMatch];
  XCTAssertTrue([grid waitForExistenceWithTimeout:8]);
  CGRect rect = grid.frame;
  id path = nil;
  const int dots[] = {0, 1, 2, 5};
  for (int i = 0; i < 4; ++i) {
    CGPoint point = CGPointMake(rect.origin.x + rect.size.width * (dots[i] % 3 + 0.5) / 3,
                                rect.origin.y + rect.size.height * (dots[i] / 3 + 0.5) / 3);
    if (!path) path = [[NSClassFromString(@"XCPointerEventPath") alloc] initForTouchAtPoint:point offset:0];
    else [path moveToPoint:point atOffset:i * 0.15];
  }
  [path liftUpAtOffset:0.6];
  id record = [[NSClassFromString(@"XCSynthesizedEventRecord") alloc]
                 initWithName:@"Test pattern" interfaceOrientation:UIInterfaceOrientationPortrait];
  [record addPointerEventPath:path];
  id runner = [NSClassFromString(@"XCTRunnerDaemonSession") sharedSession];
  if (![runner respondsToSelector:@selector(synthesizeEvent:completion:)]) {
    runner = [[XCUIDevice sharedDevice] valueForKey:@"eventSynthesizer"];
  }
  XCTAssertNotNil(runner);
  XCTestExpectation *done = [self expectationWithDescription:@"Draw pattern"];
  [runner synthesizeEvent:record completion:^(BOOL ok, NSError *error) {
    XCTAssertNil(error);
    [done fulfill];
  }];
  [self waitForExpectationsWithTimeout:5 handler:nil];
}
@end
