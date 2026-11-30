cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.8.4"
  sha256 arm:   "16129629cd37178ed0852c9f91d9d9b269e5cce984ba82dc67a6c7c7162d9f4d",
         intel: "60aaad43ba79ddc2b5ee5ba50761d1056d6f085962e86fbc694d0fc46b51148f"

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
