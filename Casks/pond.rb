cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.2"
  sha256 arm:   "998a0c8cbf6b9c59727ba4a9b8b436ba1aaf0d1734a30a2b8f35e6d30529d163",
         intel: "cccf21cf30e14c8c73055d5274aa9c94c7afae7ddb32def8c904514c69298c0c"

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
