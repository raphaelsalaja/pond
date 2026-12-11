cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.11.0"
  sha256 arm:   "16f21c504fd19fa5f8e6b5a485b8df073aaff13df503e1ab86e53716e1ca432e",
         intel: "9b1868be6162edf07f0b5d89e88e52cb7b6274efa90d50f0be8f863910da3666"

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
