cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.13.0"
  sha256 arm:   "99c676acc5c827daf83bc566c157a901b1bd0de0b1610ad62a1ae0e0341951fc",
         intel: "e627d33cf8924b5d6e6abf122335fe40a9f96df75bd467617699e1798cdaf551"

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
