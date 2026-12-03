cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.8.5"
  sha256 arm:   "920d0d7b21dad02634175833ef77116570b4c58a49916bb8a0dccfaffb76ad1b",
         intel: "1e0a3492dcd189d411cedb41ab4207a42beb5ca2cdcac42d50dee070ddfcf34e"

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
