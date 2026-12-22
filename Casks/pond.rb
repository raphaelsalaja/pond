cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.4"
  sha256 arm:   "3e5ea03f0617cb0796b2933b6bbfa07f86f3f56d69270f2b0518aa1dfa743a0c",
         intel: "3416f3a124f11040abd1f2c1bd5afec523d6a8c92e8c0574554fbba9cdc3a74b"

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
