import AppKit
import QuickLookUI
import WebKit

final class PreviewViewController: NSViewController, QLPreviewingController, WKNavigationDelegate {
  private var webView: WKWebView?
  private var allowsInitialLoad = false

  override func loadView() {
    let configuration = WKWebViewConfiguration()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    configuration.preferences.javaScriptEnabled = false
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 720, height: 520), configuration: configuration)
    webView.navigationDelegate = self
    webView.setValue(false, forKey: "drawsBackground")
    self.webView = webView
    view = webView
  }

  func preparePreviewOfFile(at url: URL, completionHandler handler: @escaping (Error?) -> Void) {
    DispatchQueue.global(qos: .userInitiated).async {
      let html = PreviewRenderer.render(url: url)
      DispatchQueue.main.async {
        self.allowsInitialLoad = true
        self.webView?.loadHTMLString(html, baseURL: Bundle(for: PreviewViewController.self).resourceURL)
        handler(nil)
      }
    }
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if allowsInitialLoad, navigationAction.navigationType == .other, navigationAction.targetFrame?.isMainFrame != false {
      allowsInitialLoad = false
      decisionHandler(.allow)
      return
    }
    decisionHandler(.cancel)
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    nil
  }
}
