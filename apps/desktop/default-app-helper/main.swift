import AppKit
import UniformTypeIdentifiers

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

var appURL = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
for _ in 0..<4 {
  appURL.deleteLastPathComponent()
}
guard appURL.pathExtension == "app" else {
  fail("Pond.app could not be found from \(appURL.path)")
}
guard let markdown = UTType("net.daringfireball.markdown") else {
  fail("The Markdown content type is unavailable")
}

var failure: Error?
var completed = false
NSWorkspace.shared.setDefaultApplication(at: appURL, toOpen: markdown, completion: { error in
  failure = error
  completed = true
})
while !completed {
  _ = RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.1))
}
if let failure {
  fail(failure.localizedDescription)
}
