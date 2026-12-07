cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.9.0"
  sha256 arm:   "bb6604b81ecb6356cade099673a813cfea8891dc701c98f7aa57ffb01f5a6eb3",
         intel: "7e9be890c7b415c3594fca314f5043d3426cf79f7a2530206e52a3825225308a"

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
