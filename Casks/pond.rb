cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.8.6"
  sha256 arm:   "03c01622395e94e925da05e1ac583954b80f4f93a8e4e24c6ea220aec00a4663",
         intel: "d0fe8e76615cc05756b25b33645194d34ae7c0bae9899a467dd568ffb7915e15"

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
