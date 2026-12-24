cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.7"
  sha256 arm:   "c4e5936c37fd9fb7eda6b12fe72817148cd5ee1df2b63ee291c9c6e90c817d22",
         intel: "083ecbbc69b9d82e2487cab4a846b1ba0774f11378c3c599844eead6e0fcdfe6"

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
