#import <Foundation/Foundation.h>

// Finder launches use the app's preferred localization. A source or scripted
// launch can select the same language as the CLI without changing OS defaults.
NS_INLINE NSString *OBInterfaceLanguage(void) {
    NSString *selected = [NSUserDefaults.standardUserDefaults stringForKey:@"OpenBrowserServiceLanguage"];
    if ([selected isEqualToString:@"en"] || [selected isEqualToString:@"zh-Hans"]) return selected;
    NSString *override = [NSProcessInfo.processInfo.environment[@"OPEN_BROWSER_LOCALE"]
                          stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!override.length) return NSBundle.mainBundle.preferredLocalizations.firstObject ?: @"en";
    NSString *language = [[override.lowercaseString componentsSeparatedByCharactersInSet:
                            [NSCharacterSet characterSetWithCharactersInString:@"-_.@"]] firstObject];
    return [language isEqualToString:@"zh"] ? @"zh-Hans" : @"en";
}

NS_INLINE NSString *OBLocalizedString(NSString *key) {
    NSString *path = [NSBundle.mainBundle pathForResource:OBInterfaceLanguage() ofType:@"lproj"];
    NSBundle *bundle = path ? [NSBundle bundleWithPath:path] : NSBundle.mainBundle;
    return [bundle localizedStringForKey:key value:key table:nil];
}
