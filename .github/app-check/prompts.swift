import CoreGraphics
import Foundation
let end = Date().addingTimeInterval(5400)
while Date() < end {
 if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] {
   let count = list.filter { ($0[kCGWindowOwnerName as String] as? String ?? "").lowercased().contains("securityagent") }.count
   print(count)
   fflush(stdout)
 }
 Thread.sleep(forTimeInterval:0.25)
}
