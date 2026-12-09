cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.9.3"
  sha256 arm:   "99c28d071062811d8d25f27e335cd502becd8db0da5e043c96571e7aeed7b1e0",
         intel: "8fe2f2973cf148225cf617ce2c60cd36e86fcf9b8d560189eb7d5fbcfb7efcf1"

  url "https://github.com/raphaelsalaja/pond/releases/download/v#{version}/Pond-#{version}-#{arch}.dmg"
  name "Pond"
  desc "Local-first archive for things you save from the web"
  homepage "https://github.com/raphaelsalaja/pond"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :ventura

  app "Pond.app"

  zap trash: [
    "~/Library/Application Support/pond",
    "~/Library/Logs/pond",
    "~/Library/Preferences/so.pond.desktop.plist",
  ]
end
