cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.9.2"
  sha256 arm:   "f4416d88716e1269aa7596fec02b8f04564599a8316fc6888ddbdf923cb8a49d",
         intel: "3f63c81e01cb12851c635334309cb52c826458c464223efbff8973fcc8369f94"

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
