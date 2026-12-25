cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.9"
  sha256 arm:   "e338fd92519b3852882ea586c76ea47263a9e5fd2f3e0458bb8d2607e5ea9fd6",
         intel: "780a68d1b873f0fb21fea1d45f37078c779bc9b9b02d47f60860acc25179bc2b"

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
