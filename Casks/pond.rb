cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.11.1"
  sha256 arm:   "1fcb2a5927f3ccaaeb9ca33f4e2f002ea5f55ee09aa14465e411ef50450fabf6",
         intel: "b829bb272cd58e4ae2f0ea9291b1a94df07ec2afa6f4a9d31b7cb20d5a550276"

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
