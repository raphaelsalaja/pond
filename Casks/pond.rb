cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.10.0"
  sha256 arm:   "27c3edfb69db3da80b831048a1a7102ffaadf0ce943e4b405aac10ee8525f98d",
         intel: "992e934e811b962d01bac7490a8f6df6215e59b8e28ed8c5b51b1ae637e96f6b"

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
