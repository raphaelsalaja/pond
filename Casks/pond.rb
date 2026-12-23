cask "pond" do
  arch arm: "arm64", intel: "x64"

  version "2.12.5"
  sha256 arm:   "a2251119a72921876d2c49b92126475dfe6d8acea5fd042dd727a998adfdf8d5",
         intel: "f26f2263aeb4bf8a93cd792362d7b8d4a202720afcd763222cf5a50f2727e1e1"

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
