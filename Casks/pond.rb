cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.8"
  sha256 arm:   "0d761b1f92ef41f9c4c97c0db4f18026671022d1c621c2a6b2c545ef64f494a4",
         intel: "b9f20101b151c2d41ab406a8732c965848fc870bdbbe0c784c0e5599e19fb7bb"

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
